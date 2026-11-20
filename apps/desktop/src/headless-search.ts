import { randomUUID } from "node:crypto";
import type { BackendClient } from "./backend-client";
import { ConnectorCommandExecutor } from "./connector-runtime";
import type { ConnectorState } from "./contracts";
import {
  HeadlessBossBrowser,
  type BossSessionCookie,
} from "./connectors/boss/headless-browser";
import { MessageSyncCursor } from "./message-sync";

type SearchBackend = Pick<
  BackendClient,
  "claim" | "readiness" | "result" | "event" | "isPaired"
>;
interface HeadlessSearchOptions {
  origin: string;
  readCookies(): Promise<BossSessionCookie[]>;
  minimumTaskIntervalMs?: number;
  onState(state: ConnectorState): void;
  saveCookies?(
    cookies: BossSessionCookie[],
    assertCurrent: () => void,
  ): Promise<void>;
}

function safeFailure(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message.replace(/^connector_fail_closed:/u, "")
      : "";
  return `connector_fail_closed:${/^[a-z0-9_.:-]{1,50}$/u.test(raw) ? raw : "headless_search_failed"}`;
}

type HeadlessSearchPhase =
  "readiness" | "claim" | "cookie_read" | "browser_open" | "execute";

/** Explicit read-only search jobs only; never owns the send/message polling path. */
export class HeadlessSearchWorker {
  private generation = 0;
  private blocked = false;
  private nextClaimAt = 0;
  private active: { close(): Promise<void> } | null = null;
  private pending: Promise<void> | null = null;
  constructor(private readonly options: HeadlessSearchOptions) {}

  poll(backend: SearchBackend, permitted: () => boolean): Promise<void> {
    if (
      this.pending ||
      this.blocked ||
      Date.now() < this.nextClaimAt ||
      !permitted() ||
      !backend.isPaired()
    )
      return Promise.resolve();
    const opening = this.generation;
    const isCurrent = () =>
      opening === this.generation && !this.blocked && permitted();
    const assertCurrent = () => {
      if (!isCurrent()) throw new Error("search_window_revoked");
    };
    this.pending = this.execute(backend, isCurrent, assertCurrent).finally(
      () => {
        this.pending = null;
      },
    );
    return this.pending;
  }

  private async execute(
    backend: SearchBackend,
    isCurrent: () => boolean,
    assertCurrent: () => void,
  ): Promise<void> {
    let actionId: string | null = null;
    let resultStarted = false;
    let browser: HeadlessBossBrowser | null = null;
    let sessionCookies: BossSessionCookie[] = [];
    let phase: HeadlessSearchPhase = "readiness";
    try {
      const ready = await backend.readiness();
      if (!isCurrent() || ready.emergency_stopped) return;
      phase = "claim";
      const command = await backend.claim(true);
      if (!command) return;
      this.nextClaimAt =
        Date.now() + Math.max(0, this.options.minimumTaskIntervalMs ?? 45_000);
      actionId = command.id;
      assertCurrent();
      if (command.kind !== "open_search")
        throw new Error("headless_readonly_command_required");
      if (!command.payload) throw new Error("headless_search_payload_missing");
      phase = "cookie_read";
      sessionCookies = await this.options.readCookies();
      assertCurrent();
      phase = "browser_open";
      browser = new HeadlessBossBrowser(this.options.origin);
      this.active = browser;
      const connector = await browser.open(sessionCookies, assertCurrent);
      sessionCookies.length = 0;
      assertCurrent();
      this.options.onState("ready");
      const executor = new ConnectorCommandExecutor(
        connector,
        {
          event: (...args) => {
            assertCurrent();
            return backend.event(...args);
          },
          result: async (...args) => {
            if (
              args[1] === "succeeded" &&
              this.options.saveCookies &&
              browser
            ) {
              assertCurrent();
              const updated = await browser.sessionCookies(assertCurrent);
              await this.options.saveCookies(updated, assertCurrent);
              updated.length = 0;
              assertCurrent();
            }
            resultStarted = true;
            if (
              isCurrent() &&
              /(?:manual_login_required|login_required)$/u.test(args[2])
            ) {
              this.blocked = true;
              this.options.onState("login_required");
            }
            await backend.result(...args);
          },
        },
        new MessageSyncCursor(),
        randomUUID,
      );
      phase = "execute";
      const outcome = await executor.execute(command, isCurrent, () => {
        if (isCurrent()) this.block();
      });
      if (isCurrent())
        this.options.onState(outcome.shouldPause ? "paused" : "ready");
    } catch (error) {
      const failure = safeFailure(error);
      const code =
        failure === "connector_fail_closed:headless_search_failed"
          ? `connector_fail_closed:headless_${phase}_failed`
          : failure;
      if (isCurrent()) {
        if (
          code.includes("captcha") ||
          code.includes("risk_control") ||
          code.endsWith(":page_blocked")
        )
          this.block();
        else if (code.includes("login_required")) {
          this.blocked = true;
          this.options.onState("login_required");
        } else this.options.onState("paused");
      }
      if (actionId && !resultStarted) {
        resultStarted = true;
        await backend.result(actionId, "failed", code).catch(() => undefined);
      }
      // Only bounded failure codes reach the backend; no URL, token or site body logs.
    } finally {
      sessionCookies.length = 0;
      await browser?.close().catch(() => undefined);
      if (this.active === browser) this.active = null;
    }
  }

  /** A challenge remains latched even after its visible window has closed. */
  block(notify = true): void {
    this.blocked = true;
    if (notify) this.options.onState("paused");
    void this.cancel().catch(() => undefined);
  }

  async cancel(): Promise<void> {
    this.generation++;
    const active = this.active;
    await active?.close();
    await this.pending;
  }

  async reopenLogin(): Promise<void> {
    await this.cancel();
    this.blocked = false;
  }
}
