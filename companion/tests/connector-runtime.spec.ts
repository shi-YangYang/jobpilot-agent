import { describe, expect, it, vi } from "vitest";

import type {
  ActionCommand,
  Capability,
  VisibleMessage,
} from "../src/contracts";
import {
  ConnectorCommandExecutor,
  ConnectorPageScheduler,
  type ConnectorCommandPort,
} from "../src/connector-runtime";
import type {
  ConversationContext,
  RecruitingConnector,
  SendTextResult,
} from "../src/connectors/connector";
import {
  BossConnector,
  type SessionPort,
  type WebContentsPort,
} from "../src/connectors/boss/connector";
import { MessageSyncCursor } from "../src/message-sync";

const capability: Capability = {
  kind: "conversation",
  connectorVersion: "boss-web-v2026.08",
  reason: "unique_conversation_root",
};

function command(
  id: string,
  target: string,
  message: string,
  kind = "send_reply",
): ActionCommand {
  return {
    id,
    kind,
    status: "leased",
    payload: {
      target_external_id: target,
      outreach: { message },
    },
  };
}

class SyntheticConversationConnector implements RecruitingConnector {
  readonly trace: string[] = [];
  private currentThread = "thread-a";
  private readonly messages = new Map<string, VisibleMessage[]>([
    ["thread-a", [this.message("thread-a", "shared-platform-id", "a-in")]],
    ["thread-b", [this.message("thread-b", "shared-platform-id", "b-in")]],
    ["thread-c", [this.message("thread-c", "c-inbound", "c-in")]],
  ]);

  detectCapability(): Promise<Capability> {
    this.trace.push(`detect:${this.currentThread}`);
    return Promise.resolve(capability);
  }

  openConversation(target: string): Promise<ConversationContext> {
    this.trace.push(`navigate:${this.currentThread}->${target}`);
    if (!this.messages.has(target))
      throw new Error("conversation_target_missing");
    this.currentThread = target;
    return Promise.resolve(this.context(target));
  }

  openExistingConversation(
    expected: ConversationContext,
  ): Promise<ConversationContext> {
    this.trace.push(`open-existing:${expected.external_thread_id}`);
    return this.openConversation(expected.external_thread_id);
  }

  sendText(
    message: string,
    expected: ConversationContext,
  ): Promise<SendTextResult> {
    this.assertExpected(expected);
    this.trace.push(`send:${this.currentThread}:${message}`);
    this.messages
      .get(this.currentThread)
      ?.push(
        this.message(
          this.currentThread,
          `out-${this.currentThread}-${message}`,
          message,
          "outbound",
        ),
      );
    return Promise.resolve({
      status: "succeeded",
      resultCode: "message_visible",
    });
  }

  syncVisibleMessages(
    expected?: ConversationContext,
  ): Promise<VisibleMessage[]> {
    if (expected) this.assertExpected(expected);
    this.trace.push(`sync:${this.currentThread}`);
    return Promise.resolve([...(this.messages.get(this.currentThread) ?? [])]);
  }

  openSearch = vi.fn<RecruitingConnector["openSearch"]>();
  scanVisibleResults = vi.fn<RecruitingConnector["scanVisibleResults"]>();
  readJobDetail = vi.fn<RecruitingConnector["readJobDetail"]>();
  openJobDetail = vi.fn<RecruitingConnector["openJobDetail"]>();
  sendFile = vi.fn<RecruitingConnector["sendFile"]>();
  takeOver = vi.fn<RecruitingConnector["takeOver"]>();
  clearSession = vi.fn<RecruitingConnector["clearSession"]>();
  stop = vi.fn<RecruitingConnector["stop"]>();

  private assertExpected(expected: ConversationContext): void {
    if (
      expected.external_thread_id !== this.currentThread ||
      expected.position_id !== `position-${this.currentThread}`
    ) {
      throw new Error("conversation_target_changed");
    }
  }

  private context(thread: string): ConversationContext {
    return {
      position_id: `position-${thread}`,
      external_thread_id: thread,
    };
  }

  private message(
    thread: string,
    externalId: string,
    body: string,
    direction: "inbound" | "outbound" = "inbound",
  ): VisibleMessage {
    return {
      position_id: `position-${thread}`,
      external_thread_id: thread,
      recruiter_id: `recruiter-${thread}`,
      recruiter_metadata: {},
      external_message_id: externalId,
      direction,
      sender: direction === "inbound" ? "recruiter" : "user",
      platform_time: "2026-08-23T01:00:00Z",
      body,
    };
  }
}

function backend(trace: string[]): {
  port: ConnectorCommandPort;
  events: Array<Record<string, unknown>>;
  results: Array<{ id: string; status: string; code: string }>;
} {
  const events: Array<Record<string, unknown>> = [];
  const results: Array<{ id: string; status: string; code: string }> = [];
  return {
    events,
    results,
    port: {
      event: <T extends Record<string, unknown>>(
        _eventId: string,
        _eventType: string,
        payload: Record<string, unknown>,
      ): Promise<T> => {
        events.push(payload);
        trace.push(`event:${String(payload.external_thread_id)}`);
        return Promise.resolve({} as T);
      },
      result: (id, status, code) => {
        results.push({ id, status, code });
        trace.push(`result:${id}:${status}`);
        return Promise.resolve();
      },
    },
  };
}

describe("deterministic Connector command and message synchronization", () => {
  it("opens the configured search before reading any page state", async () => {
    const connector = new SyntheticConversationConnector();
    connector.openSearch.mockImplementation(() => {
      connector.trace.push("open-search");
      return Promise.resolve();
    });
    connector.scanVisibleResults.mockImplementation(() => {
      connector.trace.push("scan-results");
      return Promise.resolve([]);
    });
    const targetBackend = backend(connector.trace);
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => "event-search",
    );
    const searchCommand: ActionCommand = {
      id: "cmd-search",
      kind: "open_search",
      status: "leased",
      payload: {
        target_external_id: "search-task-001",
        keywords: ["后端"],
        city: "上海",
        limit: 10,
      },
    };

    await expect(executor.execute(searchCommand)).resolves.toEqual({
      shouldPause: false,
    });
    expect(connector.trace).toEqual([
      "open-search",
      "scan-results",
      "result:cmd-search:succeeded",
    ]);
  });

  it("reports a bounded search failure reason without page content", async () => {
    const connector = new SyntheticConversationConnector();
    connector.openSearch.mockResolvedValue();
    connector.scanVisibleResults.mockRejectedValue(
      new Error("search_index_incomplete"),
    );
    const targetBackend = backend(connector.trace);
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => "event-search-failure",
    );

    await expect(
      executor.execute({
        id: "cmd-search-failure",
        kind: "open_search",
        status: "leased",
        payload: {
          target_external_id: "search-task-001",
          keywords: ["后端"],
          city: "上海",
          limit: 1,
        },
      }),
    ).resolves.toEqual({ shouldPause: true });
    expect(targetBackend.results).toEqual([
      {
        id: "cmd-search-failure",
        status: "failed",
        code: "connector_fail_closed:search_index_incomplete",
      },
    ]);
  });

  it("skips an invalid short JD and continues to the next visible job", async () => {
    const connector = new SyntheticConversationConnector();
    connector.openSearch.mockResolvedValue();
    connector.scanVisibleResults.mockResolvedValue([
      {
        external_id: "short-job",
        source_url: "https://www.zhipin.com/job_detail/short-job.html",
        title: "短描述岗位",
        company: "合成甲公司",
        location: "上海",
        salary_min: 10000,
        salary_max: 20000,
        experience: null,
        education: null,
      },
      {
        external_id: "complete-job",
        source_url: "https://www.zhipin.com/job_detail/complete-job.html",
        title: "完整描述岗位",
        company: "合成乙公司",
        location: "上海",
        salary_min: 20000,
        salary_max: 30000,
        experience: null,
        education: null,
      },
    ]);
    connector.readJobDetail
      .mockResolvedValueOnce({
        external_id: "short-job",
        source_url: "https://www.zhipin.com/job_detail/short-job.html",
        jd_text: "过短描述",
        title: "短描述岗位",
        company: "合成甲公司",
        location: "上海",
        salary_min: 10000,
        salary_max: 20000,
        experience: null,
        education: null,
      })
      .mockResolvedValueOnce({
        external_id: "complete-job",
        source_url: "https://www.zhipin.com/job_detail/complete-job.html",
        jd_text: "完整的合成职位描述",
        title: "完整描述岗位",
        company: "合成乙公司",
        location: "上海",
        salary_min: 20000,
        salary_max: 30000,
        experience: null,
        education: null,
      });
    const events: string[] = [];
    const results: Array<{ id: string; status: string; code: string }> = [];
    const executor = new ConnectorCommandExecutor(
      connector,
      {
        event: <T extends Record<string, unknown>>(
          _eventId: string,
          _eventType: string,
          payload: Record<string, unknown>,
        ): Promise<T> => {
          const externalId = String(payload.external_id);
          events.push(externalId);
          if (externalId === "short-job") {
            return Promise.reject(new Error("backend_422:jd_too_short"));
          }
          return Promise.resolve({} as T);
        },
        result: (id, status, code) => {
          results.push({ id, status, code });
          return Promise.resolve();
        },
      },
      new MessageSyncCursor(),
      () => "event-search-skip",
    );

    await expect(
      executor.execute({
        id: "cmd-search-skip",
        kind: "open_search",
        status: "leased",
        payload: {
          target_external_id: "search-task-001",
          search_task_id: "search-task-001",
          run_id: "run-001",
          keywords: ["后端"],
          city: "上海",
          limit: 2,
        },
      }),
    ).resolves.toEqual({ shouldPause: false });
    expect(events).toEqual(["short-job", "complete-job"]);
    expect(results).toEqual([
      {
        id: "cmd-search-skip",
        status: "succeeded",
        code: "bounded_search_completed",
      },
    ]);
  });

  it("navigates every requested target and synchronizes before leaving and after sending", async () => {
    const connector = new SyntheticConversationConnector();
    const trace: string[] = connector.trace;
    const targetBackend = backend(trace);
    let eventSequence = 0;
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => `event-${String((eventSequence += 1))}`,
    );

    for (const [id, target] of [
      ["cmd-b", "thread-b"],
      ["cmd-c", "thread-c"],
      ["cmd-a", "thread-a"],
    ] as const) {
      expect(
        await executor.execute(command(id, target, `message-${target}`)),
      ).toEqual({
        shouldPause: false,
      });
    }

    expect(trace.filter((entry) => entry.startsWith("navigate:"))).toEqual([
      "navigate:thread-a->thread-b",
      "navigate:thread-b->thread-c",
      "navigate:thread-c->thread-a",
    ]);
    expect(trace.filter((entry) => entry.startsWith("send:"))).toEqual([
      "send:thread-b:message-thread-b",
      "send:thread-c:message-thread-c",
      "send:thread-a:message-thread-a",
    ]);
    expect(
      targetBackend.events.map((event) => event.external_thread_id),
    ).toEqual([
      "thread-b",
      "thread-b",
      "thread-c",
      "thread-c",
      "thread-a",
      "thread-a",
    ]);
    expect(targetBackend.results).toEqual([
      { id: "cmd-b", status: "succeeded", code: "message_visible" },
      { id: "cmd-c", status: "succeeded", code: "message_visible" },
      { id: "cmd-a", status: "succeeded", code: "message_visible" },
    ]);
    for (const result of targetBackend.results) {
      const resultIndex = trace.indexOf(`result:${result.id}:succeeded`);
      const target = result.id.slice(-1);
      const sendIndex = trace.indexOf(
        `send:thread-${target}:message-thread-${target}`,
      );
      expect(trace.slice(sendIndex + 1, resultIndex)).toContain(
        `sync:thread-${target}`,
      );
    }
    expect(
      targetBackend.events.filter(
        (event) => event.external_message_id === "shared-platform-id",
      ),
    ).toHaveLength(2);
    const eventCount = targetBackend.events.length;
    expect(await executor.syncVisible()).toBe(0);
    expect(targetBackend.events).toHaveLength(eventCount);
  });

  it("uses bound position identity to reopen an existing conversation for a reply", async () => {
    const connector = new SyntheticConversationConnector();
    const targetBackend = backend(connector.trace);
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => "event-bound-reply",
    );

    await expect(
      executor.execute({
        id: "cmd-bound-reply",
        kind: "send_reply",
        position_id: "position-thread-b",
        status: "leased",
        payload: {
          position_id: "position-thread-b",
          kind: "send_reply",
          target_external_id: "thread-b",
          target_position_title: "后端工程师",
          target_company_name: "合成科技",
          trigger_source: "low_risk_intent",
          logical_period: "reply:bound",
          outreach: { message: "message-bound" },
        },
      }),
    ).resolves.toEqual({ shouldPause: false });
    expect(connector.trace).toContain("open-existing:thread-b");
    expect(connector.trace).toContain("send:thread-b:message-bound");
    expect(targetBackend.results).toEqual([
      {
        id: "cmd-bound-reply",
        status: "succeeded",
        code: "message_visible",
      },
    ]);
  });

  it("rejects a navigated direct thread when the visible conversation identity differs", async () => {
    const runtimeOrigin = "http://127.0.0.1:19002";
    let currentUrl = `${runtimeOrigin}/web/chat/index?job=thread-a`;
    const loaded: string[] = [];
    const webContents: WebContentsPort = {
      getURL: () => currentUrl,
      loadURL: (url) => {
        loaded.push(url);
        currentUrl = url;
        return Promise.resolve();
      },
      executeJavaScript: <T>(code: string): Promise<T> => {
        if (code.includes("conversation_root_count:")) {
          return Promise.resolve({
            ok: true,
            value: {
              position_id: "position-a",
              external_thread_id: "thread-a",
            },
          } as T);
        }
        return Promise.resolve(capability as T);
      },
      debugger: {
        isAttached: () => false,
        attach: () => undefined,
        detach: () => undefined,
        sendCommand: () => Promise.resolve({}),
      },
    };
    const browserSession: SessionPort = {
      clearStorageData: () => Promise.resolve(),
      clearCache: () => Promise.resolve(),
      clearAuthCache: () => Promise.resolve(),
    };
    const connector = new BossConnector(
      webContents,
      browserSession,
      () => undefined,
      runtimeOrigin,
    );
    connector.resume();

    await expect(connector.openConversation("thread-b")).rejects.toThrow(
      "conversation_target_mismatch",
    );
    expect(loaded).toEqual([`${runtimeOrigin}/thread-b`]);
  });

  it("fails closed without sending or advancing the cursor when the target is missing", async () => {
    const connector = new SyntheticConversationConnector();
    const targetBackend = backend(connector.trace);
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => "event-missing",
    );

    expect(
      await executor.execute(
        command("cmd-missing", "thread-missing", "must-not-send"),
      ),
    ).toEqual({ shouldPause: true });
    expect(
      connector.trace.some((entry) => entry.includes("must-not-send")),
    ).toBe(false);
    expect(targetBackend.results).toEqual([
      {
        id: "cmd-missing",
        status: "failed",
        code: "connector_fail_closed:conversation_target_missing",
      },
    ]);
  });

  it("preserves a bounded identity failure and never sends a mismatched reply", async () => {
    const connector = new SyntheticConversationConnector();
    connector.openExistingConversation = () =>
      Promise.reject(new Error("conversation_position_identity_mismatch"));
    const targetBackend = backend(connector.trace);
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => "event-identity-drift",
    );

    await expect(
      executor.execute({
        id: "cmd-identity-drift",
        kind: "send_reply",
        position_id: "position-thread-b",
        status: "leased",
        payload: {
          target_external_id: "thread-b",
          target_position_title: "后端工程师",
          target_company_name: "合成科技",
          outreach: { message: "must-not-send" },
        },
      }),
    ).resolves.toEqual({ shouldPause: true });
    expect(
      connector.trace.some((entry) => entry.includes("must-not-send")),
    ).toBe(false);
    expect(targetBackend.results).toEqual([
      {
        id: "cmd-identity-drift",
        status: "failed",
        code: "connector_fail_closed:conversation_position_identity_mismatch",
      },
    ]);
  });

  it("does not allow a command and a message sync to own the page concurrently", async () => {
    const scheduler = new ConnectorPageScheduler();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const trace: string[] = [];
    const first = scheduler.tryRun(async () => {
      trace.push("sync-start");
      await gate;
      trace.push("sync-end");
    });
    await Promise.resolve();

    expect(
      await scheduler.tryRun(() => {
        trace.push("command-overlap");
        return Promise.resolve();
      }),
    ).toEqual({ ran: false });
    release?.();
    await first;
    expect(
      await scheduler.tryRun(() => {
        trace.push("command-after-sync");
        return Promise.resolve();
      }),
    ).toMatchObject({ ran: true });
    expect(trace).toEqual(["sync-start", "sync-end", "command-after-sync"]);
  });

  it("reports unknown and pauses when a confirmed send cannot establish its sync boundary", async () => {
    const connector = new SyntheticConversationConnector();
    let syncCalls = 0;
    const originalSync = connector.syncVisibleMessages.bind(connector);
    connector.syncVisibleMessages = (expected) => {
      syncCalls += 1;
      if (syncCalls === 2)
        return Promise.reject(new Error("backend_unavailable"));
      return originalSync(expected);
    };
    const targetBackend = backend(connector.trace);
    const executor = new ConnectorCommandExecutor(
      connector,
      targetBackend.port,
      new MessageSyncCursor(),
      () => "event-sync-failure",
    );

    expect(
      await executor.execute(command("cmd-b", "thread-b", "message-b")),
    ).toEqual({ shouldPause: true });
    expect(targetBackend.results).toEqual([
      {
        id: "cmd-b",
        status: "unknown",
        code: "post_send_sync_failed",
      },
    ]);
  });
});
