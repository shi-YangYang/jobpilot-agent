import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import path from "node:path";

import type { ActionCommand, SearchReadCounts } from "./contracts";
import type {
  ConversationContext,
  RecruitingConnector,
  SendTextResult,
} from "./connectors/connector";
import {
  type MessageEventPort,
  MessageSyncCursor,
  syncVisibleConversation,
} from "./message-sync";

export function attachmentMatches(filePath: string, version: string): boolean {
  try {
    return (
      path.isAbsolute(filePath) &&
      /^sha256:[0-9a-f]{64}$/u.test(version) &&
      "sha256:" +
        createHash("sha256").update(readFileSync(filePath)).digest("hex") ===
        version
    );
  } catch {
    return false;
  }
}

export interface ConnectorCommandPort extends MessageEventPort {
  result(
    actionId: string,
    status: "succeeded" | "failed" | "unknown",
    resultCode: string,
    searchRead?: SearchReadCounts,
  ): Promise<void>;
}

export interface CommandExecutionOutcome {
  shouldPause: boolean;
}

type ActionPayload = NonNullable<ActionCommand["payload"]>;

type PageTaskResult<T> = { ran: false } | { ran: true; value: T };
type PollKind = "command" | "message" | "heartbeat";
interface PendingPoll {
  kind: PollKind;
  run(): Promise<void>;
  cancel(): void;
}

export class ConnectorPageScheduler {
  private busy = false;
  private readonly idleWaiters = new Set<() => void>();
  private readonly polling = new Set<PollKind>();
  private readonly pending: PendingPoll[] = [];

  async tryRun<T>(task: () => Promise<T>): Promise<PageTaskResult<T>> {
    if (this.busy) return { ran: false };
    this.busy = true;
    try {
      return { ran: true, value: await task() };
    } finally {
      this.release();
    }
  }

  // FIFO polling keeps equal-interval timers fair. A kind has at most one
  // active or pending task; timer ticks cannot accumulate stale work.
  poll<T>(
    kind: PollKind,
    isCurrent: () => boolean,
    task: () => Promise<T>,
  ): Promise<PageTaskResult<T>> {
    if (this.polling.has(kind)) return Promise.resolve({ ran: false });
    this.polling.add(kind);
    return new Promise((resolve, reject) => {
      const pending: PendingPoll = {
        kind,
        cancel: () => {
          resolve({ ran: false });
        },
        run: async () => {
          try {
            resolve(
              isCurrent() ? { ran: true, value: await task() } : { ran: false },
            );
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error("connector_poll_failed", { cause: error }),
            );
          }
        },
      };
      if (this.busy) this.pending.push(pending);
      else this.start(pending);
    });
  }

  cancelPending(): void {
    for (const pending of this.pending.splice(0)) {
      this.polling.delete(pending.kind);
      pending.cancel();
    }
  }

  private start(pending: PendingPoll): void {
    this.busy = true;
    void pending.run().finally(() => {
      this.polling.delete(pending.kind);
      this.release();
    });
  }

  private release(): void {
    const next = this.pending.shift();
    if (next) {
      this.start(next);
      return;
    }
    this.busy = false;
    for (const resolve of this.idleWaiters) resolve();
    this.idleWaiters.clear();
  }

  async waitForIdle(): Promise<void> {
    if (!this.busy) return;
    await new Promise<void>((resolve) => this.idleWaiters.add(resolve));
  }
}

const conversationActionKinds = new Set([
  "send_outreach",
  "send_reply",
  "send_follow_up",
  "confirm_interview",
  "change_interview",
  "cancel_interview",
]);

function boundedConnectorFailureCode(error: unknown): string {
  const raw = error instanceof Error ? error.message : "";
  const detail = raw.replace(/^connector_fail_closed:/u, "");
  if (!/^[a-z0-9_.:-]{1,50}$/u.test(detail)) {
    return "connector_fail_closed";
  }
  return `connector_fail_closed:${detail}`;
}

function skippableDiscoveryValidation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return new Set([
    "backend_422:jd_too_short",
    "backend_422:jd_too_long",
    "backend_422:jd_invalid",
  ]).has(error.message);
}

export class ConnectorCommandExecutor {
  constructor(
    private readonly connector: RecruitingConnector,
    private readonly backend: ConnectorCommandPort,
    private readonly cursor: MessageSyncCursor,
    private readonly eventId: () => string,
  ) {}

  syncVisible(): Promise<number> {
    return syncVisibleConversation(
      this.connector,
      this.backend,
      this.cursor,
      this.eventId,
    );
  }

  async execute(
    command: ActionCommand,
    searchIsCurrent?: () => boolean,
    onSearchAccessBlocked?: () => void,
  ): Promise<CommandExecutionOutcome> {
    const payload = command.payload;
    if (!payload) return { shouldPause: false };
    if (command.kind === "open_search")
      return this.executeSearch(
        command, payload, searchIsCurrent, onSearchAccessBlocked,
      );
    if (conversationActionKinds.has(command.kind)) {
      const message = payload.outreach?.message;
      if (!message) {
        await this.backend.result(command.id, "failed", "message_missing");
        return { shouldPause: false };
      }
      return this.executeConversationAction(command, payload, (target) =>
        this.connector.sendText(message, target),
      );
    }
    if (command.kind === "send_attachment") {
      const attachment = payload.attachment;
      if (
        !attachment ||
        !attachmentMatches(attachment.file_path, attachment.file_version) ||
        attachment.recipient_reference !== payload.target_external_id
      ) {
        await this.backend.result(
          command.id,
          "failed",
          "approved_attachment_missing",
        );
        return { shouldPause: false };
      }
      return this.executeConversationAction(command, payload, (target) =>
        attachmentMatches(attachment.file_path, attachment.file_version)
          ? this.connector.sendFile(attachment.file_path, target)
          : Promise.resolve({
              status: "failed" as const,
              resultCode: "attachment_changed",
            }),
      );
    }
    await this.backend.result(command.id, "failed", "unsupported_action_kind");
    return { shouldPause: false };
  }

  private async executeSearch(
    command: ActionCommand,
    payload: ActionPayload,
    isCurrent?: () => boolean,
    onAccessBlocked?: () => void,
  ): Promise<CommandExecutionOutcome> {
    let searchRead: SearchReadCounts | undefined;
    const assertCurrent = () => {
      if (isCurrent && !isCurrent()) throw new Error("search_window_revoked");
    };
    const documents =
      (command.trigger_source === "goal" ||
        command.trigger_source === "immediate") &&
      Array.isArray(payload.keywords) &&
      payload.keywords.some(
        (value) => typeof value === "string" && value.trim(),
      );
    try {
      assertCurrent();
      await this.connector.openSearch(
        {
          keywords: Array.isArray(payload.keywords)
            ? payload.keywords.filter(
                (value): value is string => typeof value === "string",
              )
            : [],
          city: typeof payload.city === "string" ? payload.city : null,
          salary_min:
            typeof payload.salary_min === "number" ? payload.salary_min : null,
          salary_max:
            typeof payload.salary_max === "number" ? payload.salary_max : null,
          experience:
            typeof payload.experience === "string" ? payload.experience : null,
          education:
            typeof payload.education === "string" ? payload.education : null,
          excluded_companies: Array.isArray(payload.excluded_companies)
            ? payload.excluded_companies.filter(
                (value): value is string => typeof value === "string",
              )
            : [],
        },
        assertCurrent,
        documents,
      );
      assertCurrent();
      const limit = typeof payload.limit === "number" ? payload.limit : 50;
      const jobs = await this.connector.scanVisibleResults(
        limit,
        (counts) => {
          searchRead = counts;
        },
        assertCurrent,
      );
      let verified = 0,
        incomplete = 0,
        firstReason = "";
      const skipped = (reason: string) => {
        incomplete++;
        firstReason ||= reason;
      };
      for (const job of jobs) {
        assertCurrent();
        let detail;
        if (documents) {
          const result = await this.connector.readPublishedJobDocument(
            job,
            assertCurrent,
          );
          assertCurrent();
          if (result.kind === "incomplete") {
            skipped(result.reason);
            continue;
          }
          detail = result.detail;
        } else {
          await this.connector.openJobDetail(job.source_url, assertCurrent);
          assertCurrent();
          detail = await this.connector.readJobDetail(assertCurrent, job);
        }
        assertCurrent();
        const requested = new URL(job.source_url);
        const received = new URL(detail.source_url);
        if (
          !job.external_id ||
          detail.external_id !== job.external_id ||
          received.origin !== requested.origin ||
          received.pathname !== requested.pathname ||
          !/^\/job_detail\/[A-Za-z0-9_~-]+\.html$/u.test(requested.pathname)
        )
          throw new Error("search_detail_identity_mismatch");
        try {
          await this.backend.event(this.eventId(), "job_discovered", {
            ...detail,
            run_id: payload.run_id,
            search_task_id: payload.search_task_id,
          });
        } catch (error) {
          if (skippableDiscoveryValidation(error)) {
            if (documents) skipped("invalid");
            continue;
          }
          throw error;
        }
        verified++;
      }
      assertCurrent();
      if (incomplete) {
        await this.backend.result(
          command.id,
          "failed",
          `${verified ? "public_docs_partial" : "public_docs_unavailable"}:${verified}:${incomplete}:${firstReason}`,
          searchRead,
        );
        return { shouldPause: true };
      }
      await this.backend.result(
        command.id,
        "succeeded",
        "bounded_search_completed",
        searchRead,
      );
      return { shouldPause: false };
    } catch (error) {
      const code = boundedConnectorFailureCode(error);
      // These renderer/connector codes represent an observed access gate, not
      // missing data. Revoke locally even if reporting the result later fails.
      try {
        if (
          code === "connector_fail_closed:captcha_visible" ||
          code === "connector_fail_closed:risk_control_visible" ||
          code === "connector_fail_closed:page_blocked" ||
          code === "connector_fail_closed:public_document_access_blocked"
        )
          onAccessBlocked?.();
      } finally {
        await this.backend.result(command.id, "failed", code, searchRead);
      }
      return { shouldPause: true };
    }
  }

  private async executeConversationAction(
    command: ActionCommand,
    payload: ActionPayload,
    send: (target: ConversationContext) => Promise<SendTextResult>,
  ): Promise<CommandExecutionOutcome> {
    let platformResultConfirmed = false;
    let result: SendTextResult;
    try {
      const expected = this.productionConversationContext(command, payload);
      const currentTarget =
        command.kind !== "send_outreach" &&
        expected?.company_name &&
        expected.position_title
          ? await this.connector.openExistingConversation(expected)
          : await this.connector.openConversation(
              payload.target_external_id,
              expected,
            );
      await syncVisibleConversation(
        this.connector,
        this.backend,
        this.cursor,
        this.eventId,
        currentTarget,
      );
      result = await send(currentTarget);
      if (result.status === "succeeded") {
        platformResultConfirmed = true;
        await syncVisibleConversation(
          this.connector,
          this.backend,
          this.cursor,
          this.eventId,
          currentTarget,
        );
      }
    } catch (error) {
      const afterClick =
        platformResultConfirmed ||
        (error instanceof Error && error.message.includes("after_click"));
      await this.backend.result(
        command.id,
        afterClick ? "unknown" : "failed",
        afterClick
          ? "post_send_sync_failed"
          : boundedConnectorFailureCode(error),
      );
      return { shouldPause: true };
    }
    await this.backend.result(command.id, result.status, result.resultCode);
    return { shouldPause: result.status !== "succeeded" };
  }

  private productionConversationContext(
    command: ActionCommand,
    payload: ActionPayload,
  ): ConversationContext | undefined {
    const title = payload.target_position_title;
    const company = payload.target_company_name;
    const positionId = command.position_id;
    const normalizedTitle = typeof title === "string" ? title.trim() : "";
    const normalizedCompany = typeof company === "string" ? company.trim() : "";
    const hasBoundIdentity =
      Boolean(positionId) &&
      Boolean(normalizedTitle) &&
      Boolean(normalizedCompany);
    let externalThreadId: string | undefined;
    let productionTarget = false;
    try {
      const target = new URL(payload.target_external_id);
      if (target.origin !== "https://www.zhipin.com") return undefined;
      productionTarget = true;
      externalThreadId = target.pathname.match(
        /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
      )?.[1];
    } catch {
      const directThread = payload.target_external_id.trim();
      if (/^[0-9A-Za-z_~-]{6,120}$/u.test(directThread)) {
        externalThreadId = directThread;
      }
    }
    if (!hasBoundIdentity) {
      if (productionTarget)
        throw new Error("production_conversation_mapping_missing");
      return undefined;
    }
    if (!externalThreadId)
      throw new Error("production_conversation_mapping_missing");
    if (!positionId || !normalizedTitle || !normalizedCompany)
      throw new Error("production_conversation_mapping_missing");
    return {
      position_id: positionId,
      external_thread_id: externalThreadId,
      position_title: normalizedTitle,
      company_name: normalizedCompany,
    };
  }
}
