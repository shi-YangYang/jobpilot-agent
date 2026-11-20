import { readFileSync } from "node:fs";
import path from "node:path";
import { createContext, Script } from "node:vm";

import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

import {
  confirmSentTextInDocument,
  detectCapabilityInDocument,
  prepareSendTextInDocument,
  readJobDetailInDocument,
  scanVisibleResultsInDocument,
  syncVisibleMessagesInDocument,
} from "../src/connectors/boss/dom";
import {
  ConnectorCommandExecutor,
  type ConnectorCommandPort,
} from "../src/connector-runtime";
import type {
  ConversationContext,
  RecruitingConnector,
} from "../src/connectors/connector";
import {
  BossConnector,
  type SessionPort,
  type WebContentsPort,
} from "../src/connectors/boss/connector";
import {
  MessageSyncCursor,
  syncVisibleConversation,
} from "../src/message-sync";
import {
  assertConnectorAccess,
  assertReadOnlyAccess,
} from "../src/connector-access";
import { createBossReadOnlyDiagnosticScript } from "../src/connectors/boss/read-only-diagnostic";
import {
  isAllowedSameOriginRedirectAbort,
  loadUrlUntilReady,
  loadUrlWithTimeout,
  shouldLoadBossRuntimeOrigin,
} from "../src/connectors/boss/navigation";
import {
  createBossReadOnlyJobIndexProbeScript,
  splitBossReadOnlyJobIndexProbe,
  type BossReadOnlyJobIndexProbe,
} from "../src/connectors/boss/read-only-job-index";
import { parseBossReadOnlyJobListResponse } from "../src/connectors/boss/read-only-network-capture";
import { createBossReadOnlyValueProbeScript, type BossReadOnlyValueProbe } from "../src/connectors/boss/value-probe";
import {
  BOSS_ORIGIN,
  resolveConnectorOrigin,
  runtimeVisibleFunction,
} from "../src/connectors/boss/selectors";
import { BossFixtureServer } from "./fixture-server";

const hiddenCases = [
  [
    "hidden",
    (element: HTMLElement) => {
      element.setAttribute("hidden", "");
    },
  ],
  [
    "aria-hidden",
    (element: HTMLElement) => {
      element.setAttribute("aria-hidden", "true");
    },
  ],
  ["display-none", (element: HTMLElement) => (element.style.display = "none")],
  [
    "visibility-hidden",
    (element: HTMLElement) => (element.style.visibility = "hidden"),
  ],
  [
    "visibility-collapse",
    (element: HTMLElement) => (element.style.visibility = "collapse"),
  ],
] as const;

function requiredElement(document: Document, selector: string): Element {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`fixture_element_missing:${selector}`);
  return element;
}

function requiredButton(
  document: Document,
  selector: string,
): HTMLButtonElement {
  const element = document.querySelector<HTMLButtonElement>(selector);
  if (!element) throw new Error(`fixture_button_missing:${selector}`);
  return element;
}

function wrapInNestedAncestor(
  document: Document,
  element: Element,
): HTMLElement {
  const outer = document.createElement("section");
  const inner = document.createElement("div");
  element.parentElement?.insertBefore(outer, element);
  outer.append(inner);
  inner.append(element);
  return outer;
}

function fixture(
  name: string,
  url = "https://www.zhipin.com/web/geek/jobs",
  runScripts: "outside-only" | undefined = undefined,
): JSDOM {
  const html = readFileSync(
    path.join(__dirname, "fixtures", "boss", `${name}.html`),
    "utf8",
  );
  const dom = new JSDOM(html, { url, runScripts });
  Object.assign(globalThis, {
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    InputEvent: dom.window.InputEvent,
  });
  return dom;
}

const conversationContext: ConversationContext = {
  position_id: "00000000-0000-4000-8000-000000000001",
  external_thread_id: "synthetic-thread-001",
};

class RuntimeConnectorFixture {
  readonly dom: JSDOM;
  textClicks = 0;
  fileClicks = 0;
  textBehavior: ((message: string, click: number) => void) | undefined;
  fileBehavior: ((click: number) => void) | undefined;

  private currentUrl = "http://127.0.0.1:19002/web/chat/index";
  private debuggerAttached = false;
  private objectSequence = 0;
  private readonly remoteObjects = new Map<string, unknown>();

  constructor(withFileControls = false) {
    const html = readFileSync(
      path.join(__dirname, "fixtures", "boss", "conversation.html"),
      "utf8",
    );
    this.dom = new JSDOM(html, {
      url: this.currentUrl,
      runScripts: "outside-only",
    });
    this.sendButton.addEventListener("click", () => {
      this.textClicks += 1;
      this.textBehavior?.(this.composer.value, this.textClicks);
    });
    if (withFileControls) this.installFileControls();
  }

  connector(configure?: (port: WebContentsPort) => void): BossConnector {
    const webContents: WebContentsPort = {
      getURL: () => this.currentUrl,
      loadURL: (url) => {
        this.currentUrl = url;
        return Promise.resolve();
      },
      executeJavaScript: <T>(code: string): Promise<T> =>
        Promise.resolve(this.evaluate(code) as T),
      debugger: {
        isAttached: () => this.debuggerAttached,
        attach: () => {
          this.debuggerAttached = true;
        },
        detach: () => {
          this.debuggerAttached = false;
        },
        sendCommand: (method, params = {}) =>
          this.debuggerCommand(method, params),
      },
    };
    configure?.(webContents);
    const browserSession: SessionPort = {
      clearStorageData: () => Promise.resolve(),
      clearCache: () => Promise.resolve(),
      clearAuthCache: () => Promise.resolve(),
    };
    const connector = new BossConnector(
      webContents,
      browserSession,
      () => undefined,
      "http://127.0.0.1:19002",
      { attempts: 1, intervalMs: 0 },
    );
    connector.resume();
    return connector;
  }

  appendOutboundText(id: string | null, body: string): Element {
    const element = this.dom.window.document.createElement("div");
    element.setAttribute("data-jobpilot", "message");
    if (id) element.setAttribute("data-external-id", id);
    element.setAttribute("data-direction", "outbound");
    element.setAttribute("data-sender", "user");
    element.setAttribute("data-platform-time", "2026-08-23T02:00:00Z");
    element.textContent = body;
    this.conversationRoot.append(element);
    return element;
  }

  appendOutboundAttachment(
    id: string | null,
    fileName: string | null,
  ): Element {
    const element = this.dom.window.document.createElement("div");
    element.setAttribute("data-jobpilot", "attachment");
    if (id) element.setAttribute("data-external-id", id);
    if (fileName) element.setAttribute("data-file-name", fileName);
    element.setAttribute("data-direction", "outbound");
    element.textContent = fileName ?? "未知附件";
    this.conversationRoot.append(element);
    return element;
  }

  outboundTextIds(): Array<string | null> {
    return [
      ...this.conversationRoot.querySelectorAll(
        '[data-jobpilot="message"][data-direction="outbound"]',
      ),
    ].map((element) => element.getAttribute("data-external-id"));
  }

  outboundAttachmentIds(): Array<string | null> {
    return [
      ...this.conversationRoot.querySelectorAll(
        '[data-jobpilot="attachment"][data-direction="outbound"]',
      ),
    ].map((element) => element.getAttribute("data-external-id"));
  }

  private get conversationRoot(): Element {
    return requiredElement(
      this.dom.window.document,
      '[data-jobpilot="conversation"]',
    );
  }

  private get composer(): HTMLTextAreaElement {
    const element = this.dom.window.document.querySelector<HTMLTextAreaElement>(
      '[data-jobpilot="composer"]',
    );
    if (!element) throw new Error("fixture_composer_missing");
    return element;
  }

  private get sendButton(): HTMLButtonElement {
    return requiredButton(this.dom.window.document, '[data-jobpilot="send"]');
  }

  private installFileControls(): void {
    const input = this.dom.window.document.createElement("input");
    input.type = "file";
    input.setAttribute("data-jobpilot", "file-input");
    const button = this.dom.window.document.createElement("button");
    button.type = "button";
    button.setAttribute("data-jobpilot", "send-file");
    button.textContent = "发送附件";
    button.addEventListener("click", () => {
      this.fileClicks += 1;
      this.fileBehavior?.(this.fileClicks);
    });
    this.conversationRoot.append(input, button);
  }

  private evaluate(code: string): unknown {
    return this.dom.window.eval(code);
  }

  private debuggerCommand(
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    if (method === "Runtime.evaluate") {
      const expression = params["expression"];
      if (typeof expression !== "string")
        throw new Error("fixture_expression_missing");
      const objectId = `fixture-object-${String((this.objectSequence += 1))}`;
      this.remoteObjects.set(objectId, this.evaluate(expression));
      return Promise.resolve({ result: { objectId } });
    }
    if (method === "DOM.requestNode") {
      const objectId = params["objectId"];
      return Promise.resolve({
        nodeId:
          typeof objectId === "string" && this.remoteObjects.has(objectId)
            ? 1
            : undefined,
      });
    }
    if (method === "Runtime.releaseObject") {
      const objectId = params["objectId"];
      if (typeof objectId === "string") this.remoteObjects.delete(objectId);
      return Promise.resolve({});
    }
    if (method === "DOM.setFileInputFiles") return Promise.resolve({});
    throw new Error(`fixture_debugger_command_unexpected:${method}`);
  }
}

function productionConnectorForDom(
  dom: JSDOM,
  initialUrl: string,
  transientExecuteFailures = 0,
): {
  connector: BossConnector;
  loadedUrls: string[];
  executeAttempts: () => number;
  inputEvents: Array<{ type: string; keyCode?: string }>;
  showCalls: () => number;
} {
  let currentUrl = initialUrl;
  const loadedUrls: string[] = [];
  let executeAttempts = 0;
  let showCalls = 0;
  let windowFocused = false;
  let pointer = { x: 0, y: 0 };
  const inputEvents: Array<{ type: string; keyCode?: string }> = [];
  const webContents: WebContentsPort = {
    getURL: () => currentUrl,
    loadURL: (url) => {
      currentUrl = url;
      loadedUrls.push(url);
      return Promise.resolve();
    },
    insertText: (text) => {
      const active = dom.window.document.activeElement as HTMLElement | null;
      if (!active) return Promise.reject(new Error("active_element_missing"));
      if (
        active instanceof dom.window.HTMLInputElement ||
        active instanceof dom.window.HTMLTextAreaElement
      ) {
        active.value += text;
      } else {
        active.textContent = `${active.textContent}${text}`;
      }
      active.dispatchEvent(
        new dom.window.InputEvent("input", { bubbles: true, data: text }),
      );
      return Promise.resolve();
    },
    sendInputEvent: (event) => {
      inputEvents.push(
        "keyCode" in event
          ? { type: event.type, keyCode: event.keyCode }
          : { type: event.type },
      );
      if (
        event.type === "rawKeyDown" ||
        event.type === "keyDown" ||
        event.type === "keyUp" ||
        event.type === "char"
      ) {
        if (!windowFocused) throw new Error("browser_window_not_focused");
        if (
          event.type === "rawKeyDown" ||
          event.type === "keyDown" ||
          event.type === "keyUp"
        ) {
          const active = dom.window.document.activeElement;
          active?.dispatchEvent(
            new dom.window.KeyboardEvent(
              event.type === "keyUp" ? "keyup" : "keydown",
              {
                bubbles: true,
                key: event.keyCode,
                code: event.keyCode,
              },
            ),
          );
        }
        return;
      }
      if (!("x" in event) || !("y" in event)) return;
      pointer = { x: event.x, y: event.y };
      if (event.type !== "mouseUp") return;
      const hit = [...dom.window.document.querySelectorAll<HTMLElement>("*")]
        .reverse()
        .find((element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            pointer.x >= rect.x &&
            pointer.x <= rect.x + rect.width &&
            pointer.y >= rect.y &&
            pointer.y <= rect.y + rect.height
          );
        });
      const fallback =
        dom.window.document.querySelector<HTMLElement>(
          ".startchat-dialog .send-message",
        ) ?? dom.window.document.querySelector<HTMLElement>(".op-btn-chat");
      (hit ?? fallback)?.click();
    },
    executeJavaScript: <T>(code: string): Promise<T> => {
      executeAttempts += 1;
      if (executeAttempts <= transientExecuteFailures) {
        return Promise.reject(
          new Error(
            "Script failed to execute, this normally means the frame navigated",
          ),
        );
      }
      for (const editor of dom.window.document.querySelectorAll<HTMLElement>(
        '.chat-input[contenteditable="true"]',
      )) {
        const editorWithVue = editor as HTMLElement & { __vue__?: unknown };
        if (editorWithVue.__vue__) continue;
        Object.defineProperty(editorWithVue, "__vue__", {
          configurable: true,
          value: {
            $options: { name: "Editor" },
            $parent: null,
            get enableSubmit(): boolean {
              return Boolean(editor.textContent.trim());
            },
            getInputText: (): string => editor.textContent.trim(),
          },
        });
      }
      return Promise.resolve(dom.window.eval(code) as T);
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
  return {
    connector: new BossConnector(
      webContents,
      browserSession,
      () => {
        showCalls += 1;
        windowFocused = true;
      },
      "http://127.0.0.1:19002",
    ),
    loadedUrls,
    executeAttempts: () => executeAttempts,
    inputEvents,
    showCalls: () => showCalls,
  };
}

describe("BOSS synthetic connector fixture", () => {
  it("opens the real plural BOSS jobs route for a production search", async () => {
    let currentUrl = BOSS_ORIGIN;
    const loadedUrls: string[] = [];
    let capabilityProbes = 0;
    const webContents: WebContentsPort = {
      getURL: () => currentUrl,
      loadURL: (url) => {
        currentUrl = url;
        loadedUrls.push(url);
        return Promise.resolve();
      },
      executeJavaScript: <T>() => {
        capabilityProbes += 1;
        return Promise.resolve(
          (capabilityProbes === 1
            ? {
                kind: "unknown",
                connectorVersion: "boss-web-v2026.08",
                reason: "search_root_count:0",
              }
            : {
                kind: "search",
                connectorVersion: "boss-web-v2026.08",
                reason: "unique_search_root",
              }) as T,
        );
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
      BOSS_ORIGIN,
      { attempts: 1, intervalMs: 0 },
    );
    connector.resume();

    await connector.openSearch({
      keywords: ["后端工程师"],
      city: "101120200",
      salary_min: null,
      salary_max: null,
      experience: null,
      education: null,
      excluded_companies: [],
    });

    expect(loadedUrls).toHaveLength(1);
    const target = new URL(loadedUrls[0] ?? "");
    expect(target.pathname).toBe("/web/geek/jobs");
    expect(target.searchParams.get("query")).toBe("后端工程师");
    expect(target.searchParams.get("city")).toBe("101120200");
    expect(capabilityProbes).toBe(2);
  });

  it.each([
    ['<a href="/web/geek/jobs?city=990000001">上海市</a>', "", "990000001"],
    ['<a href="/c990000005/">上海</a>', "", "990000005"],
    ['<span aria-label="当前城市">上海</span>', "?city=990000002", "990000002"],
    [
      '<main class="page-jobs"><div class="filter-condition"><div class="filter-condition-inner"><div class="city-label active">上海<i></i></div></div></div></main>',
      "?city=990000003",
      "990000003",
    ],
    [
      '<main class="page-jobs"><div class="filter-condition filter-condition-inner"><div class="city-label"><span>上海</span><i aria-hidden="true">⌄</i></div></div></main>',
      "?city=990000004",
      "990000004",
    ],
    ['<a hidden href="/web/geek/jobs?city=990000001">上海</a>', "", null],
    [
      '<a href="/web/geek/jobs?city=990000001">上海</a><a href="/web/geek/jobs?city=990000002">上海</a>',
      "",
      null,
    ],
    ['<span aria-label="当前城市">北京</span>', "?city=990000002", null],
  ])(
    "resolves city from explicit visible evidence only: %s",
    async (markup, query, expectedCode) => {
      const url = "http://127.0.0.1:19002/web/geek/jobs" + query;
      const dom = new JSDOM(
        '<main class="job-list-container"></main>' + markup,
        {
          url,
          runScripts: "outside-only",
        },
      );
      const fetch = vi.fn(() => {
        throw new Error("unexpected network access");
      });
      Object.defineProperty(dom.window, "fetch", { value: fetch });
      const { connector, loadedUrls } = productionConnectorForDom(dom, url);
      connector.resumeReadOnly();
      const operation = connector.openSearch({
        keywords: ["Python"],
        city: "上海",
        salary_min: null,
        salary_max: null,
        experience: null,
        education: null,
        excluded_companies: [],
      });
      if (expectedCode) {
        await operation;
        expect(loadedUrls).toHaveLength(1);
        expect(new URL(loadedUrls[0]!).searchParams.get("city")).toBe(
          expectedCode,
        );
      } else {
        await expect(operation).rejects.toThrow(
          /city_code_(?:unresolved|ambiguous)/u,
        );
        expect(loadedUrls).toEqual([]);
      }
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("retries a read when the BOSS renderer navigates between frames", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="chat-container">
        <input class="boss-search-input" type="text" placeholder="搜索联系人" />
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/chat",
        runScripts: "outside-only",
      },
    );
    const { connector, executeAttempts } = productionConnectorForDom(
      dom,
      dom.window.location.href,
      1,
    );
    connector.resume();

    await expect(
      connector.inspectExistingConversationList({
        position_id: "00000000-0000-4000-8000-000000000001",
        external_thread_id: "realjob001",
        position_title: "高级电商美工",
        company_name: "奎文区格美服饰服装店",
      }),
    ).resolves.toMatchObject({ searchInputCount: 1 });
    expect(executeAttempts()).toBe(2);
  });

  it("loads the BOSS origin for both empty and debugger-created blank pages", () => {
    expect(shouldLoadBossRuntimeOrigin("", BOSS_ORIGIN)).toBe(true);
    expect(shouldLoadBossRuntimeOrigin("about:blank", BOSS_ORIGIN)).toBe(true);
    expect(
      shouldLoadBossRuntimeOrigin(`${BOSS_ORIGIN}/web/geek/jobs`, BOSS_ORIGIN),
    ).toBe(false);
  });

  it("accepts only an ERR_ABORTED redirect that already reached the exact BOSS origin", () => {
    expect(
      isAllowedSameOriginRedirectAbort(
        new Error("ERR_ABORTED (-3) loading BOSS"),
        "https://www.zhipin.com/weifang/?seoRefer=index",
        BOSS_ORIGIN,
      ),
    ).toBe(true);
    expect(
      isAllowedSameOriginRedirectAbort(
        new Error("ERR_FAILED (-2) loading BOSS"),
        "https://www.zhipin.com/weifang/",
        BOSS_ORIGIN,
      ),
    ).toBe(false);
    expect(
      isAllowedSameOriginRedirectAbort(
        new Error("ERR_ABORTED (-3) loading BOSS"),
        "https://example.invalid/redirect",
        BOSS_ORIGIN,
      ),
    ).toBe(false);
  });

  it("stops a BOSS navigation whose load promise never settles", async () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const pending = loadUrlWithTimeout(
        {
          loadURL: () => new Promise<void>(() => undefined),
          stop,
        },
        BOSS_ORIGIN,
        15_000,
      );
      const rejected = expect(pending).rejects.toThrow(
        "boss_runtime_load_timeout",
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await rejected;
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("still rejects a timed-out navigation when its renderer already disappeared", async () => {
    vi.useFakeTimers();
    try {
      const pending = loadUrlWithTimeout(
        {
          loadURL: () => new Promise<void>(() => undefined),
          stop: () => {
            throw new Error("renderer_destroyed");
          },
        },
        BOSS_ORIGIN,
        15_000,
      );
      const rejected = expect(pending).rejects.toThrow(
        "boss_runtime_load_timeout",
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await rejected;
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not stop a BOSS navigation that completes before the deadline", async () => {
    const stop = vi.fn();
    await expect(
      loadUrlWithTimeout(
        { loadURL: () => Promise.resolve(), stop },
        BOSS_ORIGIN,
        15_000,
      ),
    ).resolves.toBeUndefined();
    expect(stop).not.toHaveBeenCalled();
  });

  it("accepts a usable document even when Electron's load promise stays pending", async () => {
    vi.useFakeTimers();
    try {
      const stop = vi.fn();
      const isReady = vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true);
      const pending = loadUrlUntilReady(
        {
          loadURL: () => new Promise<void>(() => undefined),
          stop,
        },
        BOSS_ORIGIN,
        isReady,
        15_000,
        100,
      );
      await vi.advanceTimersByTimeAsync(100);
      await expect(pending).resolves.toBeUndefined();
      expect(stop).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows a loopback Fixture Origin only in explicit acceptance mode", () => {
    expect(resolveConnectorOrigin(false)).toBe(BOSS_ORIGIN);
    expect(() =>
      resolveConnectorOrigin(false, "http://127.0.0.1:41000"),
    ).toThrow("fixture_origin_requires_acceptance_mode");
    expect(resolveConnectorOrigin(true, "http://127.0.0.1:41000")).toBe(
      "http://127.0.0.1:41000",
    );
    expect(() =>
      resolveConnectorOrigin(true, "https://www.zhipin.com"),
    ).toThrow("fixture_origin_must_be_loopback_http_origin");
    expect(() =>
      resolveConnectorOrigin(true, "http://127.0.0.1:41000/path"),
    ).toThrow("fixture_origin_must_be_loopback_http_origin");
  });

  it.each([
    [false, true, true, "ready", "companion_not_paired"],
    [true, false, true, "ready", "local_connector_incompatible"],
    [true, true, false, "ready", "local_connector_incompatible"],
    [true, true, true, "incompatible", "connector_not_authorized"],
  ])(
    "blocks openBoss when paired=%s local=%s override=%s state=%s",
    (paired, localCompatible, override, state, reason) => {
      expect(() => {
        assertConnectorAccess(paired, localCompatible, {
          enabled: true,
          configured: true,
          missing: [],
          connector_state: state as "ready" | "incompatible" | "disabled",
          local_compatibility_override: override,
        });
      }).toThrow(reason);
    },
  );

  it("allows an authorized fresh connector to transition from disabled to ready", () => {
    expect(() => {
      assertConnectorAccess(true, true, {
        enabled: true,
        configured: true,
        missing: [],
        connector_state: "disabled",
        local_compatibility_override: true,
      });
    }).not.toThrow();
  });

  it("reports only a redacted path pattern for a search card without a stable job id", () => {
    const card = (href: string) =>
      `<section class="job-card-wrap"><a href="${href}"><i class="job-name"></i><i class="job-salary"></i><i class="company-location"></i></a></section>`;
    const dom = new JSDOM(
      `<main class="job-list-container">${card("/job_detail/synthetic001.html")}${card("/web/geek/job")}</main>`,
      {
        runScripts: "outside-only",
        url: "https://www.zhipin.com/web/geek/jobs",
      },
    );
    const report = dom.window.eval(
      createBossReadOnlyDiagnosticScript(BOSS_ORIGIN),
    ) as {
      adapter_probe: {
        candidate_link_record_count: number;
        ready: boolean;
        skipped_record_count: number;
        unresolved_link_path_patterns: string[];
        valid_path_id_count: number;
      };
    };
    expect(report.adapter_probe).toMatchObject({
      candidate_link_record_count: 1,
      ready: false,
      skipped_record_count: 1,
      unresolved_link_path_patterns: ["/web/geek/job"],
      valid_path_id_count: 1,
    });
  });

  it.each([
    {
      expectedKind: "search",
      html: `<main class="job-list-container"><section class="job-card-wrap"><a href="/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html"><i class="job-name">Synthetic Title</i><i class="job-salary">20-30K</i><i class="company-location">Synthetic Location</i><i class="boss-name">Synthetic Company Signal</i><ul class="tag-list"><li>Synthetic Metadata</li></ul></a></section></main>`,
      privateValue: "Synthetic Title",
      url: "https://www.zhipin.com/web/geek/jobs",
    },
    {
      expectedKind: "detail",
      html: `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><h2>职位描述</h2><div class="job-sec-text">Synthetic private JD with enough characters to pass the bounded completeness requirement without exposing its value.</div></section><section class="job-detail-section"><div class="job-sec-text">Synthetic other section</div></section></main>`,
      privateValue: "Synthetic private JD",
      url: "https://www.zhipin.com/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html",
    },
    {
      expectedKind: "conversation",
      html: `<main class="chat-container"><section class="message-item item-friend" data-mid="synthetic-message"><i class="message-content">Synthetic Secret Body</i><time class="time">2026-08-23 12:00</time></section><div class="chat-input"><div contenteditable="true"></div></div><button class="btn-send"></button></main>`,
      privateValue: "Synthetic Secret Body",
      url: "https://www.zhipin.com/web/geek/chat?friendId=synthetic-private-value",
    },
  ])(
    "validates sanitized real $expectedKind values without returning page content",
    async ({ expectedKind, html, privateValue, url }) => {
      const source = createBossReadOnlyValueProbeScript(BOSS_ORIGIN);
      expect(source).not.toMatch(
        /\.value|cookie|localStorage|sessionStorage|innerHTML|outerHTML/u,
      );
      const dom = new JSDOM(html, { runScripts: "outside-only", url });
      const report = (await dom.window.eval(source)) as {
        kind: string;
        ready: boolean;
        write_actions_executed: number;
        conversation: { query_parameter_names: string[] } | null;
      };
      expect(report).toEqual(
        expect.objectContaining({
          kind: expectedKind,
          ready: true,
          write_actions_executed: 0,
        }),
      );
      expect(JSON.stringify(report)).not.toContain(privateValue);
      expect(JSON.stringify(report)).not.toContain("synthetic-private-value");
      if (expectedKind === "conversation") {
        expect(report.conversation?.query_parameter_names).toEqual([
          "friendId",
        ]);
      }
    },
  );

  it("inherits a visible conversation time group for messages without an embedded time", async () => {
    const dom = new JSDOM(
      `<main class="chat-container">
        <div class="item-time"><time class="time">2026-08-23 12:00</time></div>
        <section class="message-item item-friend" data-mid="synthetic-inbound">
          <i class="message-content">Synthetic inbound body</i>
        </section>
        <section class="message-item item-myself" data-mid="synthetic-outbound">
          <i class="message-content">Synthetic outbound body</i>
          <time class="time">2026-08-23 12:01</time>
        </section>
      </main>`,
      {
        runScripts: "outside-only",
        url: "https://www.zhipin.com/web/geek/chat?ka=header-message",
      },
    );

    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      write_actions_executed: number;
      conversation: {
        direct_platform_time_count: number;
        inherited_platform_time_count: number;
        platform_time_marker_count: number;
        platform_time_count: number;
      };
    };

    expect(report.ready).toBe(true);
    expect(report.conversation).toEqual(
      expect.objectContaining({
        direct_platform_time_count: 1,
        inherited_platform_time_count: 1,
        platform_time_marker_count: 1,
        platform_time_count: 2,
      }),
    );
    expect(report.write_actions_executed).toBe(0);
    expect(JSON.stringify(report)).not.toContain("2026-08-23 12:00");
    expect(JSON.stringify(report)).not.toContain("2026-08-23 12:01");
    expect(JSON.stringify(report)).not.toContain("Synthetic inbound body");
    expect(JSON.stringify(report)).not.toContain("Synthetic outbound body");
  });

  it("decodes an obfuscated salary by matching rendered glyphs without exposing it", async () => {
    const privateSalary = "\uE001-\uE002K";
    const html = `<main class="job-list-container"><section class="job-card-wrap"><a href="/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html"><i class="job-name">Synthetic Title</i><i class="job-salary" aria-label="private-accessible-salary">${privateSalary}</i><i class="company-location">Synthetic Location</i><i class="boss-name">Synthetic Company Signal</i><ul class="tag-list"><li>Synthetic Metadata</li></ul></a></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/web/geek/jobs",
    });
    const glyphAlpha = new Map([
      ["\uE001", 2],
      ["\uE002", 5],
    ]);
    class SyntheticCanvas {
      width = 0;
      height = 0;

      getContext() {
        let rendered = "";
        return {
          clearRect() {},
          fillStyle: "",
          font: "",
          textBaseline: "",
          fillText(value: string) {
            rendered = value;
          },
          getImageData() {
            const digit = glyphAlpha.get(rendered) ?? Number(rendered);
            return { data: new Uint8ClampedArray([0, 0, 0, digit + 1]) };
          },
        };
      }
    }
    Object.defineProperty(dom.window, "OffscreenCanvas", {
      configurable: true,
      value: SyntheticCanvas,
    });
    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      search: {
        salary_nonempty_count: number;
        salary_parseable_count: number;
        salary_ascii_range_count: number;
        salary_fullwidth_digit_count: number;
        salary_private_use_count: number;
        salary_unit_signal_count: number;
        salary_accessible_label_count: number;
        salary_canvas_attempt_count: number;
        salary_canvas_confident_count: number;
      };
    };

    expect(report.ready).toBe(true);
    expect(report.search).toEqual(
      expect.objectContaining({
        salary_nonempty_count: 1,
        salary_parseable_count: 1,
        salary_ascii_range_count: 0,
        salary_fullwidth_digit_count: 0,
        salary_private_use_count: 1,
        salary_unit_signal_count: 1,
        salary_accessible_label_count: 1,
        salary_canvas_attempt_count: 1,
        salary_canvas_confident_count: 1,
      }),
    );
    expect(JSON.stringify(report)).not.toContain(privateSalary);
    expect(JSON.stringify(report)).not.toContain("private-accessible-salary");
  });

  it("builds a private search index from one visible same-origin list response", async () => {
    const privateSecurityId = "synthetic-private-security-id";
    const jobId = "87e40b2a2dc71caf0HF-2Nm9FFA~";
    const html = `<main class="job-list-container"><section class="job-card-wrap"><a href="/job_detail/${jobId}.html"><i class="job-name">Synthetic Title</i><i class="job-salary">20-30K</i><i class="company-location">Synthetic Location</i><i class="boss-name">Synthetic Company</i></a></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/web/geek/jobs",
    });
    const apiUrl =
      "https://www.zhipin.com/wapi/zpgeek/pc/recommend/job/list.json?page=1&pageSize=15&city=101020100&_=1787492321000";
    Object.defineProperty(dom.window.performance, "getEntriesByType", {
      configurable: true,
      value: () => [{ name: apiUrl }],
    });
    const fetchMock = vi.fn();
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: fetchMock,
    });

    const probe = (await dom.window.eval(
      createBossReadOnlyJobIndexProbeScript(BOSS_ORIGIN, [
        {
          company: "Synthetic Company",
          job_id: jobId,
          security_id: privateSecurityId,
          title: "Synthetic Title",
        },
      ]),
    )) as BossReadOnlyJobIndexProbe;
    const splitProbe = splitBossReadOnlyJobIndexProbe(probe);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(splitProbe.records).toEqual([
      { job_id: jobId, security_id: privateSecurityId },
    ]);
    expect(splitProbe.summary).toEqual(
      expect.objectContaining({
        ready: true,
        reason: "search_api_index_ready",
        resource_candidate_count: 1,
        allowed_resource_count: 1,
        request_count: 0,
        http_ok_count: 1,
        schema_valid_count: 1,
        visible_record_count: 1,
        api_record_count: 1,
        captured_record_count: 1,
        job_id_match_count: 1,
        title_match_count: 1,
        company_match_count: 1,
        identity_match_count: 1,
        query_parameter_names: ["_", "city", "page", "pageSize"],
        unknown_query_parameter_names: [],
        write_actions_executed: 0,
      }),
    );
    expect(JSON.stringify(splitProbe.summary)).not.toContain(privateSecurityId);
    expect(JSON.stringify(splitProbe.summary)).not.toContain(jobId);
  });

  it("extracts only bounded job access fields from a captured list response", () => {
    const privateSecurityId = "synthetic-private-security-id";
    const jobId = "87e40b2a2dc71caf0HF-2Nm9FFA~";
    const candidates = parseBossReadOnlyJobListResponse(
      JSON.stringify({
        code: 0,
        zpData: {
          jobList: [
            {
              brandName: "Synthetic Company",
              encryptJobId: jobId,
              ignoredPrivateField: "must-not-be-retained",
              jobName: "Synthetic Title",
              securityId: privateSecurityId,
            },
          ],
        },
      }),
    );

    expect(candidates).toEqual([
      {
        company: "Synthetic Company",
        job_id: jobId,
        security_id: privateSecurityId,
        title: "Synthetic Title",
      },
    ]);
    expect(JSON.stringify(candidates)).not.toContain("must-not-be-retained");
  });

  it("does not request a search resource with an unknown query parameter", async () => {
    const privateQueryValue = "synthetic-private-query-value";
    const html = `<main class="job-list-container"><section class="job-card-wrap"><a href="/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html"><i class="job-name">Synthetic Title</i><i class="boss-name">Synthetic Company</i></a></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/web/geek/jobs",
    });
    Object.defineProperty(dom.window.performance, "getEntriesByType", {
      configurable: true,
      value: () => [
        {
          name: `https://www.zhipin.com/wapi/zpgeek/search/joblist.json?page=1&unexpected=${privateQueryValue}`,
        },
      ],
    });
    const fetchMock = vi.fn();
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: fetchMock,
    });

    const probe = (await dom.window.eval(
      createBossReadOnlyJobIndexProbeScript(BOSS_ORIGIN),
    )) as BossReadOnlyJobIndexProbe;
    const splitProbe = splitBossReadOnlyJobIndexProbe(probe);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(splitProbe.records).toEqual([]);
    expect(splitProbe.summary).toEqual(
      expect.objectContaining({
        ready: false,
        reason: "search_api_query_not_allowed",
        allowed_resource_count: 0,
        request_count: 0,
        query_parameter_names: ["page", "unexpected"],
        unknown_query_parameter_names: ["unexpected"],
      }),
    );
    expect(JSON.stringify(splitProbe.summary)).not.toContain(privateQueryValue);
  });

  it("selects the unique keyword-linked JD when the real section has no known label", async () => {
    const privateDescription =
      "Synthetic private JD long enough to satisfy the bounded description completeness gate safely.";
    const html = `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><h2>岗位技能</h2><ul class="job-keyword-list"><li>Synthetic Skill</li></ul><div class="job-sec-text">${privateDescription}</div></section><section class="job-detail-section"><h2>企业信息</h2><div class="job-sec-text">Synthetic private company introduction.</div></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html",
    });
    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      detail: {
        labelled_description_count: number;
        keyword_linked_description_count: number;
        selected_description_count: number;
        selected_description_length: number;
      };
    };

    expect(report.ready).toBe(true);
    expect(report.detail).toEqual(
      expect.objectContaining({
        labelled_description_count: 0,
        keyword_linked_description_count: 1,
        selected_description_count: 1,
        selected_description_length: privateDescription.length,
      }),
    );
    expect(JSON.stringify(report)).not.toContain(privateDescription);
  });

  it("selects the semantic inner detail item when an outer section has two text blocks", async () => {
    const privateDescription =
      "Synthetic private JD long enough to satisfy the bounded description completeness gate safely.";
    const html = `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><div class="detail-section-item"><h3 class="title-item">职位详情</h3><div class="job-sec-text">${privateDescription}</div></div><div class="detail-section-item"><h3 class="title-item">福利待遇</h3><div class="job-sec-text">Synthetic private benefits.</div></div><div class="detail-section-item"><h3 class="title-item">岗位技能</h3><ul class="job-keyword-list"><li>Synthetic Skill</li></ul></div></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html",
    });
    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      detail: {
        semantic_item_description_count: number;
        keyword_linked_description_count: number;
        selected_description_count: number;
        selected_description_length: number;
        description_heading_category_counts: Record<string, number>;
      };
    };

    expect(report.ready).toBe(true);
    expect(report.detail).toEqual(
      expect.objectContaining({
        semantic_item_description_count: 1,
        keyword_linked_description_count: 2,
        selected_description_count: 1,
        selected_description_length: privateDescription.length,
      }),
    );
    expect(report.detail.description_heading_category_counts).toMatchObject({
      benefits: 1,
      detail: 1,
    });
    expect(JSON.stringify(report)).not.toContain(privateDescription);
  });

  it("associates each text block with its nearest preceding semantic heading", async () => {
    const privateDescription =
      "Synthetic private JD long enough to satisfy the bounded description completeness gate safely.";
    const html = `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><h3 class="title-item">职位描述</h3><div class="detail-section-item"><div class="job-sec-text">${privateDescription}</div></div><h3 class="title-item">福利待遇</h3><div class="detail-section-item"><div class="job-sec-text">Synthetic private benefits.</div></div></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html",
    });
    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      detail: {
        semantic_item_description_count: number;
        preceding_heading_description_count: number;
        selected_description_count: number;
        selected_description_length: number;
        preceding_heading_category_counts: Record<string, number>;
      };
    };

    expect(report.ready).toBe(true);
    expect(report.detail).toEqual(
      expect.objectContaining({
        semantic_item_description_count: 0,
        preceding_heading_description_count: 1,
        selected_description_count: 1,
        selected_description_length: privateDescription.length,
      }),
    );
    expect(report.detail.preceding_heading_category_counts).toMatchObject({
      benefits: 1,
      description: 1,
    });
    expect(JSON.stringify(report)).not.toContain(privateDescription);
  });

  it("uses one search-indexed same-origin detail GET when ambiguous DOM text cannot identify the JD", async () => {
    const privateDescription =
      "Synthetic private API JD long enough to satisfy the bounded description completeness gate safely.";
    const privateSecurityId = "synthetic-private-security-id";
    const jobId = "87e40b2a2dc71caf0HF-2Nm9FFA~";
    const html = `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><div class="job-sec-text">Synthetic ambiguous text one with enough content to remain a candidate.</div><div class="job-sec-text">Synthetic ambiguous text two with enough content to remain a candidate.</div></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: `https://www.zhipin.com/job_detail/${jobId}.html`,
    });
    const apiUrl = `https://www.zhipin.com/wapi/zpgeek/job/detail.json?securityId=${privateSecurityId}`;
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        headers: { get: () => "application/json; charset=utf-8" },
        json: () =>
          Promise.resolve({
            code: 0,
            zpData: {
              jobInfo: {
                encryptJobId: jobId,
                jobName: "Synthetic Detail Title",
                postDescription: privateDescription,
              },
              brandComInfo: { brandName: "Synthetic Company" },
            },
          }),
      }),
    );
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: fetchMock,
    });

    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN, {
        job_id: jobId,
        security_id: privateSecurityId,
      }),
    )) as {
      ready: boolean;
      detail: {
        value_source: string;
        api_resource_candidate_count: number;
        api_allowed_resource_count: number;
        api_request_count: number;
        api_http_ok_count: number;
        api_schema_valid_count: number;
        api_identity_match_count: number;
        api_search_index_match_count: number;
        api_query_parameter_names: string[];
        api_reason: string;
        selected_description_length: number;
      };
    };

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      apiUrl,
      expect.objectContaining({
        cache: "no-store",
        credentials: "same-origin",
        method: "GET",
        redirect: "error",
      }),
    );
    expect(report.ready).toBe(true);
    expect(report.detail).toEqual(
      expect.objectContaining({
        value_source: "same_origin_api",
        api_resource_candidate_count: 0,
        api_allowed_resource_count: 1,
        api_request_count: 1,
        api_http_ok_count: 1,
        api_schema_valid_count: 1,
        api_identity_match_count: 1,
        api_search_index_match_count: 1,
        api_query_parameter_names: ["securityId"],
        api_reason: "detail_api_value_ready",
        selected_description_length: privateDescription.length,
      }),
    );
    expect(JSON.stringify(report)).not.toContain(privateDescription);
    expect(JSON.stringify(report)).not.toContain(privateSecurityId);
  });

  it("does not request a detail resource with non-allowlisted query parameters", async () => {
    const privateSecurityId = "synthetic-private-security-id";
    const html = `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><div class="job-sec-text">Synthetic ambiguous text one with enough content to remain a candidate.</div><div class="job-sec-text">Synthetic ambiguous text two with enough content to remain a candidate.</div></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: "https://www.zhipin.com/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html",
    });
    Object.defineProperty(dom.window.performance, "getEntriesByType", {
      configurable: true,
      value: () => [
        {
          name: `https://www.zhipin.com/wapi/zpgeek/job/detail.json?securityId=${privateSecurityId}&unexpected=1`,
        },
      ],
    });
    const fetchMock = vi.fn();
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: fetchMock,
    });

    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      detail: {
        api_allowed_resource_count: number;
        api_request_count: number;
        api_query_parameter_names: string[];
        api_reason: string;
      };
    };

    expect(fetchMock).not.toHaveBeenCalled();
    expect(report.ready).toBe(false);
    expect(report.detail).toEqual(
      expect.objectContaining({
        api_allowed_resource_count: 0,
        api_request_count: 0,
        api_query_parameter_names: ["securityId", "unexpected"],
        api_reason: "detail_api_resource_ambiguous_or_disallowed",
      }),
    );
    expect(JSON.stringify(report)).not.toContain(privateSecurityId);
  });

  it("rejects an allowlisted detail response whose identity differs from the visible page", async () => {
    const privateDescription =
      "Synthetic mismatched private API JD long enough to satisfy the schema gate safely.";
    const privateSecurityId = "synthetic-private-security-id";
    const jobId = "87e40b2a2dc71caf0HF-2Nm9FFA~";
    const html = `<main class="job-detail"><div class="job-primary"><h1>Synthetic Detail Title</h1><i class="salary">20-30K</i><i class="text-desc">Synthetic Location</i><i class="text-desc">Synthetic Experience</i><i class="text-desc">Synthetic Education</i></div><section class="job-detail-company"><i class="company-name">Synthetic Company</i></section><section class="job-detail-section"><div class="job-sec-text">Synthetic ambiguous text one with enough content to remain a candidate.</div><div class="job-sec-text">Synthetic ambiguous text two with enough content to remain a candidate.</div></section></main>`;
    const dom = new JSDOM(html, {
      runScripts: "outside-only",
      url: `https://www.zhipin.com/job_detail/${jobId}.html`,
    });
    Object.defineProperty(dom.window.performance, "getEntriesByType", {
      configurable: true,
      value: () => [
        {
          name: `https://www.zhipin.com/wapi/zpgeek/job/detail.json?securityId=${privateSecurityId}`,
        },
      ],
    });
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: vi.fn(() =>
        Promise.resolve({
          ok: true,
          headers: { get: () => "application/json" },
          json: () =>
            Promise.resolve({
              code: 0,
              zpData: {
                jobInfo: {
                  encryptJobId: jobId,
                  jobName: "Different Job Title",
                  postDescription: privateDescription,
                },
                brandComInfo: { brandName: "Synthetic Company" },
              },
            }),
        }),
      ),
    });

    const report = (await dom.window.eval(
      createBossReadOnlyValueProbeScript(BOSS_ORIGIN),
    )) as {
      ready: boolean;
      detail: {
        value_source: string;
        selected_description_count: number;
        api_schema_valid_count: number;
        api_identity_match_count: number;
        api_reason: string;
      };
    };

    expect(report.ready).toBe(false);
    expect(report.detail).toEqual(
      expect.objectContaining({
        value_source: "none",
        selected_description_count: 0,
        api_schema_valid_count: 1,
        api_identity_match_count: 0,
        api_reason: "detail_api_identity_mismatch",
      }),
    );
    expect(JSON.stringify(report)).not.toContain(privateDescription);
    expect(JSON.stringify(report)).not.toContain(privateSecurityId);
  });

  it("allows openBoss only after pairing and backend authorization", () => {
    expect(() => {
      assertConnectorAccess(true, true, {
        enabled: true,
        configured: true,
        missing: [],
        connector_state: "ready",
        local_compatibility_override: true,
      });
    }).not.toThrow();
  });

  it("allows read-only BOSS access after pairing without enabling automation", () => {
    expect(() => {
      assertReadOnlyAccess(false);
    }).toThrow("companion_not_paired");
    expect(() => {
      assertReadOnlyAccess(true);
    }).not.toThrow();
  });

  it("collects structural diagnostics without reading page content or storage", () => {
    const dom = fixture("search", undefined, "outside-only");
    requiredElement(
      dom.window.document,
      '[data-jobpilot="search-results"]',
    ).classList.add("job-list-box");
    const source = createBossReadOnlyDiagnosticScript(BOSS_ORIGIN);
    expect(source).not.toMatch(
      /textContent|innerText|outerHTML|\.value|cookie|localStorage|sessionStorage/u,
    );
    const report = dom.window.eval(source) as {
      page_hint: string;
      path_pattern: string;
      visible_counts: { link: number };
      class_tokens: Array<{ token: string }>;
      data_attribute_names: string[];
      adapter_probe: {
        ready: boolean;
        reason: string;
        record_count: number;
        stable_id_count: number;
        candidate_link_record_count: number;
        valid_path_id_count: number;
        skipped_record_count: number;
        unresolved_link_path_patterns: string[];
        write_actions_executed: number;
      };
    };
    expect(report.page_hint).toBe("search");
    expect(report.path_pattern).toBe("/web/geek/jobs");
    expect(report.visible_counts.link).toBeGreaterThan(0);
    expect(report.class_tokens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ token: "job-list-box" }),
      ]),
    );
    expect(report.data_attribute_names).toContain("data-jobpilot");
    expect(report.adapter_probe).toMatchObject({
      ready: true,
      reason: "search_structure_ready",
      record_count: 1,
      stable_id_count: 1,
      candidate_link_record_count: 1,
      valid_path_id_count: 1,
      skipped_record_count: 0,
      unresolved_link_path_patterns: [],
      write_actions_executed: 0,
    });

    const verification = fixture(
      "login",
      "https://www.zhipin.com/web/passport/zp/verify.html",
      "outside-only",
    );
    const verificationReport = verification.window.eval(source) as {
      page_hint: string;
    };
    expect(verificationReport.page_hint).toBe("verification");
  });

  it.each([
    {
      expectedKind: "search",
      html: `<main class="job-list-container"><section class="job-card-wrap"><a href="/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html"><i class="job-name"></i><i class="job-salary"></i><i class="company-location"></i></a></section></main>`,
      url: "https://www.zhipin.com/web/geek/jobs",
    },
    {
      expectedKind: "detail",
      html: `<main class="job-detail"><div class="job-primary"><h1></h1><i class="salary"></i></div><section class="job-detail-company"><i class="company-name"></i></section><section class="job-detail-section"><div class="job-sec-text"></div></section></main>`,
      url: "https://www.zhipin.com/job_detail/87e40b2a2dc71caf0HF-2Nm9FFA~.html",
    },
    {
      expectedKind: "conversation",
      html: `<main class="chat-container"><section class="message-item item-friend" data-mid="synthetic-message"><i class="message-content"></i></section><div class="chat-input"><div contenteditable="true"></div></div><button class="btn-send"></button></main>`,
      url: "https://www.zhipin.com/web/geek/chat",
    },
  ])(
    "marks a sanitized real $expectedKind structure ready without write actions",
    ({ expectedKind, html, url }) => {
      const dom = new JSDOM(html, { runScripts: "outside-only", url });
      const report = dom.window.eval(
        createBossReadOnlyDiagnosticScript(BOSS_ORIGIN),
      ) as {
        path_pattern: string;
        adapter_probe: {
          kind: string;
          ready: boolean;
          write_actions_executed: number;
        };
      };
      expect(report.adapter_probe).toEqual(
        expect.objectContaining({
          kind: expectedKind,
          ready: true,
          write_actions_executed: 0,
        }),
      );
      expect(
        detectCapabilityInDocument(
          dom.window.document,
          dom.window.location.href,
        ).kind,
      ).toBe(expectedKind);
      if (expectedKind === "detail") {
        expect(report.path_pattern).toBe("/job_detail/:id.html");
      }
    },
  );

  it.each([
    ["search", "search"],
    ["detail", "detail"],
    ["conversation", "conversation"],
    ["login", "login_required"],
    ["captcha", "captcha"],
    ["risk-control", "risk_control"],
    ["dom-changed", "unknown"],
  ])(
    "detects %s as %s and lets challenge states win over actionable roots",
    (name, expected) => {
      const dom = fixture(name);
      expect(
        detectCapabilityInDocument(
          dom.window.document,
          dom.window.location.href,
        ).kind,
      ).toBe(expected);
    },
  );

  it("fails closed when Origin leaves the allowlist", () => {
    const dom = fixture("search", "https://example.invalid/jobs");
    expect(
      detectCapabilityInDocument(dom.window.document, dom.window.location.href),
    ).toMatchObject({
      kind: "unknown",
      reason: "origin_not_allowed",
    });
  });

  it("scans only visible bounded results and rejects incomplete cards", () => {
    const dom = fixture("search");
    expect(scanVisibleResultsInDocument(dom.window.document, 50)).toEqual([
      {
        external_id: "synthetic-job-001",
        source_url: "https://www.zhipin.com/job_detail/synthetic-job-001.html",
        title: "后端工程师",
        company: "合成科技",
        location: "上海",
        salary_min: 20000,
        salary_max: 30000,
        experience: "3-5年",
        education: "本科",
      },
    ]);
    const card = requiredElement(
      dom.window.document,
      '[data-jobpilot="job-card"]',
    );
    card.removeAttribute("data-external-id");
    expect(() => scanVisibleResultsInDocument(dom.window.document, 50)).toThrow(
      "job_card_incomplete",
    );
  });

  it("fails closed for zero or multiple actionable roots", () => {
    const empty = fixture("dom-changed");
    expect(
      detectCapabilityInDocument(
        empty.window.document,
        empty.window.location.href,
      ),
    ).toMatchObject({ kind: "unknown" });

    const duplicated = fixture("search");
    const root = requiredElement(
      duplicated.window.document,
      '[data-jobpilot="search-results"]',
    );
    root.parentElement?.append(root.cloneNode(true));
    expect(
      detectCapabilityInDocument(
        duplicated.window.document,
        duplicated.window.location.href,
      ),
    ).toMatchObject({ kind: "unknown", reason: "search_root_count:2" });
    expect(() =>
      scanVisibleResultsInDocument(duplicated.window.document, 50),
    ).toThrow("capability_not_search");
  });

  it.each(hiddenCases)(
    "treats a search root under a %s ancestor as non-actionable",
    (_name, hide) => {
      const dom = fixture("search");
      const root = requiredElement(
        dom.window.document,
        '[data-jobpilot="search-results"]',
      );
      hide(wrapInNestedAncestor(dom.window.document, root));
      expect(
        detectCapabilityInDocument(
          dom.window.document,
          dom.window.location.href,
        ),
      ).toMatchObject({ kind: "unknown", reason: "unsupported_dom" });
      expect(() =>
        scanVisibleResultsInDocument(dom.window.document, 50),
      ).toThrow("capability_not_search");
    },
  );

  it.each(["detail", "conversation"])(
    "rejects a %s root under a hidden ancestor",
    (name) => {
      const url =
        name === "detail"
          ? "https://www.zhipin.com/job_detail/synthetic-job-001.html"
          : "https://www.zhipin.com/web/chat/index";
      const dom = fixture(name, url);
      const root = requiredElement(
        dom.window.document,
        `[data-jobpilot="${name === "detail" ? "job-detail" : "conversation"}"]`,
      );
      wrapInNestedAncestor(dom.window.document, root).hidden = true;
      expect(
        detectCapabilityInDocument(
          dom.window.document,
          dom.window.location.href,
        ).kind,
      ).toBe("unknown");
    },
  );

  it.each(hiddenCases)(
    "keeps the runtime visibility helper aligned for a %s ancestor",
    (_name, hide) => {
      const dom = fixture("conversation");
      const composer = requiredElement(
        dom.window.document,
        '[data-jobpilot="composer"]',
      );
      const ancestor = wrapInNestedAncestor(dom.window.document, composer);
      const context = createContext({
        getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      });
      const evaluated: unknown = new Script(
        `(${runtimeVisibleFunction})`,
      ).runInContext(context);
      if (typeof evaluated !== "function") {
        throw new Error("runtime_visible_function_invalid");
      }
      const runtimeVisible = evaluated as (element: Element) => boolean;
      expect(runtimeVisible(composer)).toBe(true);
      hide(ancestor);
      expect(runtimeVisible(composer)).toBe(false);
    },
  );

  it("requires exactly one complete JD before returning text", () => {
    const dom = fixture(
      "detail",
      "https://www.zhipin.com/job_detail/synthetic-job-001.html",
    );
    expect(readJobDetailInDocument(dom.window.document)).toMatchObject({
      external_id: "synthetic-job-001",
      title: "后端工程师",
      salary_min: 20000,
      salary_max: 30000,
      experience: "3-5年",
      education: "本科",
    });
    const description = requiredElement(
      dom.window.document,
      '[data-jobpilot="job-description"]',
    );
    description.removeAttribute("data-complete");
    expect(() => readJobDetailInDocument(dom.window.document)).toThrow(
      "job_detail_incomplete",
    );
  });

  it("rejects hidden ancestor data at job, detail, and message read boundaries", () => {
    const search = fixture("search");
    const card = requiredElement(
      search.window.document,
      '[data-external-id="synthetic-job-001"]',
    );
    wrapInNestedAncestor(search.window.document, card).hidden = true;
    expect(scanVisibleResultsInDocument(search.window.document, 50)).toEqual(
      [],
    );

    const detail = fixture(
      "detail",
      "https://www.zhipin.com/job_detail/synthetic-job-001.html",
    );
    const description = requiredElement(
      detail.window.document,
      '[data-jobpilot="job-description"]',
    );
    wrapInNestedAncestor(detail.window.document, description).hidden = true;
    expect(() => readJobDetailInDocument(detail.window.document)).toThrow(
      "detail_description_count:0",
    );

    const conversation = fixture(
      "conversation",
      "https://www.zhipin.com/web/chat/index",
    );
    const firstMessage = requiredElement(
      conversation.window.document,
      '[data-external-id="message-001"]',
    );
    wrapInNestedAncestor(conversation.window.document, firstMessage).hidden =
      true;
    expect(
      syncVisibleMessagesInDocument(conversation.window.document).map(
        (message) => message.external_message_id,
      ),
    ).toEqual(["message-002"]);
  });

  it.each([0, 2])(
    "rejects %s matching send buttons without clicking",
    (count) => {
      const dom = fixture(
        "conversation",
        "https://www.zhipin.com/web/chat/index",
      );
      const existing = requiredElement(
        dom.window.document,
        '[data-jobpilot="send"]',
      );
      if (count === 0) existing.remove();
      if (count === 2) existing.parentElement?.append(existing.cloneNode(true));
      expect(() =>
        prepareSendTextInDocument(dom.window.document, "合成消息"),
      ).toThrow(`send_button_count:${String(count)}`);
    },
  );

  it("rejects a hidden or disabled target and confirms only exact outbound text", () => {
    const dom = fixture(
      "conversation",
      "https://www.zhipin.com/web/chat/index",
    );
    const button = requiredButton(
      dom.window.document,
      '[data-jobpilot="send"]',
    );
    button.disabled = true;
    expect(() =>
      prepareSendTextInDocument(dom.window.document, "合成消息"),
    ).toThrow("send_button_disabled");
    button.disabled = false;
    const click = prepareSendTextInDocument(dom.window.document, "合成消息");
    expect(click()).toBe(true);
    expect(confirmSentTextInDocument(dom.window.document, "合成消息")).toBe(
      false,
    );
    const sent = dom.window.document.createElement("div");
    sent.setAttribute("data-jobpilot", "message");
    sent.setAttribute("data-direction", "outbound");
    sent.textContent = "合成消息";
    dom.window.document.body.append(sent);
    expect(confirmSentTextInDocument(dom.window.document, "合成消息")).toBe(
      true,
    );
  });

  it("attributes first and consecutive identical sends to a new stable message id", async () => {
    const fixture = new RuntimeConnectorFixture();
    fixture.textBehavior = (message, click) => {
      fixture.appendOutboundText(`current-send-${String(click)}`, message);
    };
    const connector = fixture.connector();

    await expect(
      connector.sendText("连续相同文案", conversationContext),
    ).resolves.toEqual({ status: "succeeded", resultCode: "message_visible" });
    await expect(
      connector.sendText("连续相同文案", conversationContext),
    ).resolves.toEqual({ status: "succeeded", resultCode: "message_visible" });
    expect(fixture.textClicks).toBe(2);
    expect(fixture.outboundTextIds()).toEqual([
      "message-002",
      "current-send-1",
      "current-send-2",
    ]);
  });

  it("keeps the Fixture platform id stable between send response and rendered history", async () => {
    const server = new BossFixtureServer();
    await server.start();
    try {
      const response = await fetch(`${server.origin}/fixture/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job: "primary", message: "稳定标识文案" }),
      });
      const result = (await response.json()) as {
        confirmed: boolean;
        externalId: string | null;
      };
      expect(result).toMatchObject({
        confirmed: true,
        externalId: "fixture-out-primary-0",
      });
      const page = await fetch(
        `${server.origin}/web/chat/index?job=primary`,
      ).then((value) => value.text());
      expect(page).toContain('data-external-id="fixture-out-primary-0"');

      server.armUnknownResult();
      const unknown = await fetch(`${server.origin}/fixture/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job: "primary", message: "稳定标识文案" }),
      }).then(
        (value) =>
          value.json() as Promise<{
            confirmed: boolean;
            externalId: string | null;
          }>,
      );
      expect(unknown).toMatchObject({ confirmed: false, externalId: null });
      expect(
        server
          .sendAttempts()
          .filter((attempt) => attempt.message === "稳定标识文案"),
      ).toHaveLength(2);
    } finally {
      await server.close();
    }
  });

  it("accepts a repeated body only when this click creates a new stable id", async () => {
    const fixture = new RuntimeConnectorFixture();
    const before = fixture.outboundTextIds();
    fixture.textBehavior = (message) => {
      fixture.appendOutboundText("current-repeat", message);
    };

    await expect(
      fixture.connector().sendText("你好，我偏好上海。", conversationContext),
    ).resolves.toEqual({ status: "succeeded", resultCode: "message_visible" });
    expect(before).toEqual(["message-002"]);
    expect(fixture.outboundTextIds()).toEqual([
      "message-002",
      "current-repeat",
    ]);
    expect(fixture.textClicks).toBe(1);
  });

  it("reports one unknown Action and pauses when repeated text creates no new id", async () => {
    const fixture = new RuntimeConnectorFixture();
    const connector = fixture.connector();
    const before = fixture.outboundTextIds();
    const results: Array<{ id: string; status: string; code: string }> = [];
    let eventCount = 0;
    const backend: ConnectorCommandPort = {
      event: <T extends Record<string, unknown>>(): Promise<T> => {
        eventCount += 1;
        return Promise.resolve({} as T);
      },
      result: (id, status, code) => {
        results.push({ id, status, code });
        return Promise.resolve();
      },
    };
    const executor = new ConnectorCommandExecutor(
      connector,
      backend,
      new MessageSyncCursor(),
      () => "repeat-text-event",
    );

    await expect(
      executor.execute({
        id: "repeat-text-action",
        kind: "send_reply",
        status: "leased",
        payload: {
          target_external_id: "synthetic-thread-001",
          outreach: { message: "你好，我偏好上海。" },
        },
      }),
    ).resolves.toEqual({ shouldPause: true });
    expect(fixture.outboundTextIds()).toEqual(before);
    expect(fixture.textClicks).toBe(1);
    expect(results).toEqual([
      {
        id: "repeat-text-action",
        status: "unknown",
        code: "confirmation_timeout",
      },
    ]);
    expect(eventCount).toBe(2);
  });

  it("navigates to the authorized conversation before probing an unstable startup page", async () => {
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "后端工程师",
    };
    let stopped = false;
    let page: "startup" | "conversation" = "startup";
    let syncCalls = 0;
    const navigation: string[] = [];
    const connector = {
      detectCapability: () => {
        if (page === "startup") {
          stopped = true;
          return Promise.resolve({
            kind: "unknown" as const,
            connectorVersion: "boss-web-v2026.08" as const,
            reason: "search_root_count:0",
          });
        }
        return Promise.resolve({
          kind: "conversation" as const,
          connectorVersion: "boss-web-v2026.08" as const,
          reason: "unique_conversation_overlay_root",
        });
      },
      openConversation: () => {
        if (stopped) return Promise.reject(new Error("connector_stopped"));
        navigation.push("detail-contact-overlay");
        page = "conversation";
        return Promise.resolve(expected);
      },
      openExistingConversation: () => {
        if (stopped) return Promise.reject(new Error("connector_stopped"));
        navigation.push("existing-conversation");
        page = "conversation";
        return Promise.resolve(expected);
      },
      syncVisibleMessages: () => {
        syncCalls += 1;
        return Promise.resolve([]);
      },
      sendText: () =>
        Promise.resolve({
          status: "succeeded" as const,
          resultCode: "message_visible",
        }),
    } as unknown as RecruitingConnector;
    const results: Array<{ status: string; code: string }> = [];
    const backend: ConnectorCommandPort = {
      event: <T extends Record<string, unknown>>(): Promise<T> =>
        Promise.resolve({} as T),
      result: (_id, status, code) => {
        results.push({ status, code });
        return Promise.resolve();
      },
    };
    const executor = new ConnectorCommandExecutor(
      connector,
      backend,
      new MessageSyncCursor(),
      () => "startup-race-event",
    );

    await expect(
      executor.execute({
        id: "startup-race-action",
        position_id: expected.position_id,
        kind: "send_outreach",
        status: "executing",
        payload: {
          target_external_id:
            "https://www.zhipin.com/job_detail/realjob001.html",
          target_position_title: "后端工程师",
          target_company_name: "合成科技",
          outreach: { message: "单次授权消息" },
        },
      }),
    ).resolves.toEqual({ shouldPause: false });
    expect(navigation).toEqual(["detail-contact-overlay"]);
    expect(syncCalls).toBe(2);
    expect(results).toEqual([{ status: "succeeded", code: "message_visible" }]);
  });

  it("does not treat whitespace-normalized history as the current result", async () => {
    const fixture = new RuntimeConnectorFixture();
    await expect(
      fixture
        .connector()
        .sendText("  你好，我偏好上海。  ", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "confirmation_timeout",
    });
    expect(fixture.textClicks).toBe(1);
    expect(fixture.outboundTextIds()).toEqual(["message-002"]);
  });

  it("ignores an identical outbound object outside the verified thread", async () => {
    const fixture = new RuntimeConnectorFixture();
    const otherThread = fixture.dom.window.document.createElement("section");
    otherThread.setAttribute("data-thread-id", "synthetic-thread-other");
    const message = fixture.dom.window.document.createElement("div");
    message.setAttribute("data-jobpilot", "message");
    message.setAttribute("data-external-id", "other-thread-message");
    message.setAttribute("data-direction", "outbound");
    message.textContent = "跨会话相同文案";
    otherThread.append(message);
    fixture.dom.window.document.body.append(otherThread);

    await expect(
      fixture.connector().sendText("跨会话相同文案", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "confirmation_timeout",
    });
    expect(fixture.textClicks).toBe(1);
  });

  it("does not treat DOM reordering or a duplicate historical node as new", async () => {
    const fixture = new RuntimeConnectorFixture();
    fixture.textBehavior = () => {
      const historical = requiredElement(
        fixture.dom.window.document,
        '[data-external-id="message-002"]',
      );
      historical.parentElement?.prepend(historical.cloneNode(true));
      historical.parentElement?.append(historical);
    };

    await expect(
      fixture.connector().sendText("你好，我偏好上海。", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "confirmation_timeout",
    });
    expect(fixture.textClicks).toBe(1);
    expect(new Set(fixture.outboundTextIds())).toEqual(
      new Set(["message-002"]),
    );
  });

  it("returns unknown without clicking when the text baseline lacks stable ids", async () => {
    const fixture = new RuntimeConnectorFixture();
    fixture.appendOutboundText(null, "无法建立身份基线");

    await expect(
      fixture.connector().sendText("全新文案", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "message_identity_unstable",
    });
    expect(fixture.textClicks).toBe(0);
  });

  it("returns unknown when the new text object has no stable id", async () => {
    const fixture = new RuntimeConnectorFixture();
    fixture.textBehavior = (message) => {
      fixture.appendOutboundText(null, message);
    };

    await expect(
      fixture.connector().sendText("无标识新消息", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "message_identity_unstable",
    });
    expect(fixture.textClicks).toBe(1);
  });

  it("returns unknown when the conversation identity drifts after the click", async () => {
    const fixture = new RuntimeConnectorFixture();
    fixture.textBehavior = (message) => {
      fixture.appendOutboundText("new-before-drift", message);
      requiredElement(
        fixture.dom.window.document,
        '[data-jobpilot="conversation"]',
      ).setAttribute("data-thread-id", "synthetic-thread-other");
    };

    await expect(
      fixture.connector().sendText("页面漂移", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "message_identity_unstable",
    });
    expect(fixture.textClicks).toBe(1);
  });

  it("attributes an attachment only to a new stable id with the approved filename", async () => {
    const fixture = new RuntimeConnectorFixture(true);
    fixture.appendOutboundAttachment("historical-attachment", "approved.pdf");
    fixture.fileBehavior = () => {
      fixture.appendOutboundAttachment("current-attachment", "approved.pdf");
    };

    await expect(
      fixture
        .connector()
        .sendFile("C:\\synthetic\\approved.pdf", conversationContext),
    ).resolves.toEqual({
      status: "succeeded",
      resultCode: "attachment_visible",
    });
    expect(fixture.fileClicks).toBe(1);
    expect(fixture.outboundAttachmentIds()).toEqual([
      "historical-attachment",
      "current-attachment",
    ]);
  });

  it("does not confirm an attachment from historical presence alone", async () => {
    const fixture = new RuntimeConnectorFixture(true);
    fixture.appendOutboundAttachment("historical-attachment", "approved.pdf");
    const before = fixture.outboundAttachmentIds();

    await expect(
      fixture
        .connector()
        .sendFile("C:\\synthetic\\approved.pdf", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "upload_confirmation_timeout",
    });
    expect(fixture.fileClicks).toBe(1);
    expect(fixture.outboundAttachmentIds()).toEqual(before);
  });

  it.each(["detached", "tearing down"] as const)(
    "preserves an uncertain attachment outcome when its window closes (%s)",
    async (debuggerState) => {
      const fixture = new RuntimeConnectorFixture(true);
      let destroyed = false;
      let destroyedDebuggerReads = 0;
      fixture.fileBehavior = () => {
        destroyed = true;
      };
      const connector = fixture.connector((wc) => {
        const port = wc.debugger;
        const isAttached = port.isAttached.bind(port);
        port.isAttached = () => {
          if (!destroyed) return isAttached();
          if (debuggerState === "tearing down")
            throw new Error("Object has been destroyed");
          return false;
        };
        Object.defineProperty(wc, "debugger", {
          get() {
            if (destroyed) {
              destroyedDebuggerReads++;
              throw new Error("Object has been destroyed");
            }
            return port;
          },
        });
        const execute = wc.executeJavaScript.bind(wc);
        wc.executeJavaScript = <T>(script: string, gesture?: boolean) =>
          destroyed
            ? Promise.reject(new Error("Object has been destroyed"))
            : execute<T>(script, gesture);
      });

      await expect(
        connector.sendFile(path.resolve("synthetic", "approved.pdf"), conversationContext),
      ).resolves.toEqual({
        status: "unknown",
        resultCode: "upload_result_unknown",
      });
      expect(fixture.fileClicks).toBe(1);
      expect(destroyedDebuggerReads).toBe(0);
    },
  );

  it("returns unknown when the new attachment lacks a stable id", async () => {
    const fixture = new RuntimeConnectorFixture(true);
    fixture.fileBehavior = () => {
      fixture.appendOutboundAttachment(null, "approved.pdf");
    };

    await expect(
      fixture
        .connector()
        .sendFile("C:\\synthetic\\approved.pdf", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "attachment_identity_unstable",
    });
    expect(fixture.fileClicks).toBe(1);
  });

  it("returns unknown when the new attachment does not match the approved file", async () => {
    const fixture = new RuntimeConnectorFixture(true);
    fixture.fileBehavior = () => {
      fixture.appendOutboundAttachment("current-attachment", "other.pdf");
    };

    await expect(
      fixture
        .connector()
        .sendFile("C:\\synthetic\\approved.pdf", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "attachment_identity_unstable",
    });
    expect(fixture.fileClicks).toBe(1);
  });

  it("returns unknown without clicking when the attachment baseline lacks stable ids", async () => {
    const fixture = new RuntimeConnectorFixture(true);
    fixture.appendOutboundAttachment(null, "historical.pdf");

    await expect(
      fixture
        .connector()
        .sendFile("C:\\synthetic\\approved.pdf", conversationContext),
    ).resolves.toEqual({
      status: "unknown",
      resultCode: "attachment_identity_unstable",
    });
    expect(fixture.fileClicks).toBe(0);
  });

  it.each(["visibility:hidden", "display:none"])(
    "rejects a composer hidden by computed CSS: %s",
    (style) => {
      const dom = fixture(
        "conversation",
        "https://www.zhipin.com/web/chat/index",
      );
      const composer = requiredElement(
        dom.window.document,
        '[data-jobpilot="composer"]',
      );
      composer.setAttribute("style", style);
      expect(() =>
        prepareSendTextInDocument(dom.window.document, "合成消息"),
      ).toThrow("composer_count:0");
    },
  );

  it.each(
    hiddenCases.flatMap(([name, hide]) => [
      [`${name}-self`, hide, false] as const,
      [`${name}-ancestor`, hide, true] as const,
    ]),
  )(
    "rejects a %s composer with no input or click side effect",
    (_name, hide, useAncestor) => {
      const dom = fixture(
        "conversation",
        "https://www.zhipin.com/web/chat/index",
      );
      const composer = requiredElement(
        dom.window.document,
        '[data-jobpilot="composer"]',
      ) as HTMLTextAreaElement;
      const button = requiredButton(
        dom.window.document,
        '[data-jobpilot="send"]',
      );
      composer.value = "原始输入";
      let inputEvents = 0;
      let clicks = 0;
      composer.addEventListener("input", () => (inputEvents += 1));
      button.addEventListener("click", () => (clicks += 1));
      hide(
        useAncestor
          ? wrapInNestedAncestor(dom.window.document, composer)
          : composer,
      );
      expect(() =>
        prepareSendTextInDocument(dom.window.document, "合成消息"),
      ).toThrow("composer_count:0");
      expect(composer.value).toBe("原始输入");
      expect(inputEvents).toBe(0);
      expect(clicks).toBe(0);
    },
  );

  it.each(
    hiddenCases.flatMap(([name, hide]) => [
      [`${name}-self`, hide, false] as const,
      [`${name}-ancestor`, hide, true] as const,
    ]),
  )(
    "rejects a %s send target before input or click",
    (_name, hide, useAncestor) => {
      const dom = fixture(
        "conversation",
        "https://www.zhipin.com/web/chat/index",
      );
      const composer = requiredElement(
        dom.window.document,
        '[data-jobpilot="composer"]',
      ) as HTMLTextAreaElement;
      const button = requiredButton(
        dom.window.document,
        '[data-jobpilot="send"]',
      );
      composer.value = "原始输入";
      let inputEvents = 0;
      let clicks = 0;
      composer.addEventListener("input", () => (inputEvents += 1));
      button.addEventListener("click", () => (clicks += 1));
      hide(
        useAncestor
          ? wrapInNestedAncestor(dom.window.document, button)
          : button,
      );
      expect(() =>
        prepareSendTextInDocument(dom.window.document, "合成消息"),
      ).toThrow("send_button_count:0");
      expect(composer.value).toBe("原始输入");
      expect(inputEvents).toBe(0);
      expect(clicks).toBe(0);
    },
  );

  it.each(["conversation-root", "composer", "send-button"])(
    "revalidates %s visibility after preparation and refuses the click",
    (target) => {
      const dom = fixture(
        "conversation",
        "https://www.zhipin.com/web/chat/index",
      );
      const button = requiredButton(
        dom.window.document,
        '[data-jobpilot="send"]',
      );
      let clicks = 0;
      button.addEventListener("click", () => (clicks += 1));
      const confirm = prepareSendTextInDocument(
        dom.window.document,
        "合成消息",
      );
      const selector =
        target === "conversation-root"
          ? '[data-jobpilot="conversation"]'
          : target === "composer"
            ? '[data-jobpilot="composer"]'
            : '[data-jobpilot="send"]';
      wrapInNestedAncestor(
        dom.window.document,
        requiredElement(dom.window.document, selector),
      ).hidden = true;
      expect(confirm()).toBe(false);
      expect(clicks).toBe(0);
    },
  );

  it("does not confirm an outbound message hidden by an ancestor", () => {
    const dom = fixture(
      "conversation",
      "https://www.zhipin.com/web/chat/index",
    );
    const message = requiredElement(
      dom.window.document,
      '[data-external-id="message-002"]',
    );
    wrapInNestedAncestor(dom.window.document, message).hidden = true;
    expect(
      confirmSentTextInDocument(dom.window.document, "你好，我偏好上海。"),
    ).toBe(false);
  });

  it("syncs visible messages in platform order and rejects incomplete data", () => {
    const dom = fixture(
      "conversation",
      "https://www.zhipin.com/web/chat/index",
    );
    const messages = syncVisibleMessagesInDocument(dom.window.document);
    expect(messages.map((message) => message.external_message_id)).toEqual([
      "message-001",
      "message-002",
    ]);
    expect(messages[0]).toMatchObject({
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "synthetic-thread-001",
      recruiter_id: "synthetic-recruiter-001",
    });
    dom.window.document
      .querySelector('[data-external-id="message-002"]')
      ?.removeAttribute("data-platform-time");
    expect(() => syncVisibleMessagesInDocument(dom.window.document)).toThrow(
      "message_incomplete",
    );
  });

  it("runs the real message polling chain once per raw visible message", async () => {
    const dom = fixture(
      "conversation",
      "https://www.zhipin.com/web/chat/index",
    );
    const messages = syncVisibleMessagesInDocument(dom.window.document);
    const connector = {
      detectCapability: () =>
        Promise.resolve({
          kind: "conversation" as const,
          connectorVersion: "boss-web-v2026.08" as const,
          reason: "unique_conversation_root",
        }),
      syncVisibleMessages: () => Promise.resolve(messages),
    } as unknown as RecruitingConnector;
    const events: Array<{
      eventId: string;
      eventType: string;
      payload: Record<string, unknown>;
    }> = [];
    const backend = {
      event: <T extends Record<string, unknown>>(
        eventId: string,
        eventType: string,
        payload: Record<string, unknown>,
      ): Promise<T> => {
        events.push({ eventId, eventType, payload });
        return Promise.resolve({} as T);
      },
    };
    const cursor = new MessageSyncCursor();
    let sequence = 0;
    const eventId = () => `synthetic-sync-${String((sequence += 1))}`;
    expect(
      await syncVisibleConversation(connector, backend, cursor, eventId),
    ).toBe(2);
    expect(
      await syncVisibleConversation(connector, backend, cursor, eventId),
    ).toBe(0);
    expect(events.map((event) => event.eventType)).toEqual([
      "message_synced",
      "message_synced",
    ]);
    expect(events.map((event) => event.payload.external_message_id)).toEqual([
      "message-001",
      "message-002",
    ]);
    expect(events[0]?.payload).not.toHaveProperty("intent");
    expect(events[0]?.payload).not.toHaveProperty("candidate");
  });

  it("reads complete production search cards without a capture and rejects a conflicting capture", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="job-list-container">
        <article class="job-card-wrap">
          <a href="/job_detail/realjob001.html"><span class="job-name">后端工程师</span></a>
          <span class="job-salary">20-30K</span>
          <span class="company-name">合成科技</span>
          <span class="company-location">上海</span>
          <ul class="tag-list"><li>3-5年</li><li>本科</li></ul>
        </article>
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/jobs",
        runScripts: "outside-only",
      },
    );
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.setCapturedJobCandidatesProvider(() => [
      {
        job_id: "realjob001",
        security_id: "synthetic-security-id-0001",
        title: "后端工程师",
        company: "合成科技",
      },
    ]);
    connector.resumeReadOnly();

    const observe = vi.fn();
    await expect(connector.scanVisibleResults(50, observe)).resolves.toEqual([
      {
        external_id: "realjob001",
        source_url: "https://www.zhipin.com/job_detail/realjob001.html",
        title: "后端工程师",
        company: "合成科技",
        location: "上海",
        salary_min: 20000,
        salary_max: 30000,
        experience: "3-5年",
        education: "本科",
      },
    ]);

    expect(observe).toHaveBeenLastCalledWith({
      visible_job_count: 1,
      protocol_job_count: 1,
      indexed_job_count: 1,
    });
    connector.setCapturedJobCandidatesProvider(() => []);
    await expect(connector.scanVisibleResults(50, observe)).rejects.toThrow(
      "search_identity_not_indexed",
    );
    expect(observe).toHaveBeenLastCalledWith({
      visible_job_count: 1,
      protocol_job_count: 0,
      indexed_job_count: 0,
    });
    connector.setCapturedJobCandidatesProvider(() => null);
    await expect(
      connector.scanVisibleResults(50, observe),
    ).resolves.toMatchObject([
      {
        external_id: "realjob001",
        title: "后端工程师",
        company: "合成科技",
      },
    ]);

    expect(observe).toHaveBeenLastCalledWith({
      visible_job_count: 1,
      protocol_job_count: null,
      indexed_job_count: null,
    });

    const knownCard = requiredElement(dom.window.document, ".job-card-wrap");
    const anonymous = knownCard.cloneNode(true) as HTMLElement;
    anonymous.insertAdjacentHTML("afterbegin", '<a class="boss-info is-anonymous"></a>');
    knownCard.before(anonymous);
    await expect(connector.scanVisibleResults(50, observe)).resolves.toHaveLength(1);
    expect(observe).toHaveBeenLastCalledWith({
      visible_job_count: 2, protocol_job_count: null, indexed_job_count: null, anonymous_skipped_count: 1,
    });
    anonymous.remove();

    requiredElement(dom.window.document, ".job-salary").textContent = "面议";
    await expect(connector.scanVisibleResults(50)).resolves.toMatchObject([
      {
        external_id: "realjob001",
        salary_min: null,
        salary_max: null,
      },
    ]);

    connector.setCapturedJobCandidatesProvider(() => [
      {
        job_id: "realjob001",
        security_id: "synthetic-security-id-0001",
        title: "不匹配的岗位",
        company: "合成科技",
      },
    ]);
    const extra = requiredElement(
      dom.window.document,
      ".job-card-wrap",
    ).cloneNode(true) as HTMLElement;
    extra.querySelector(".job-name")!.textContent = "不匹配的岗位";
    requiredElement(dom.window.document, ".job-list-container").append(extra);
    await expect(connector.scanVisibleResults(50, observe)).rejects.toThrow(
      "search_identity_not_indexed",
    );
    expect(observe).toHaveBeenLastCalledWith({
      visible_job_count: 2,
      protocol_job_count: 1,
      indexed_job_count: 1,
    });
    extra.remove();

    connector.setCapturedJobCandidatesProvider(() => null);
    requiredElement(dom.window.document, ".company-location").remove();
    await expect(connector.scanVisibleResults(50)).rejects.toThrow(
      "job_card_incomplete:location",
    );
  });

  it("uses the BOSS route to ignore persistent roots from another page type", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="job-list-container"></main><aside class="chat-container"></aside>`,
      {
        url: "http://127.0.0.1:19002/web/geek/jobs",
        runScripts: "outside-only",
      },
    );
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );

    await expect(connector.detectCapability()).resolves.toMatchObject({
      kind: "search",
      reason: "unique_search_root",
    });

    requiredElement(dom.window.document, ".job-list-container").remove();
    await expect(connector.detectCapability()).resolves.toMatchObject({
      kind: "unknown",
      reason: "search_root_count:0",
    });
  });

  it("reads a production detail page without fixture-only attributes", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="job-detail">
        <section class="job-primary">
          <div class="name"><h1>后端工程师</h1></div>
          <span class="salary">20-30K</span>
          <span class="text-desc">上海</span><span class="text-desc">3-5年</span><span class="text-desc">本科</span>
        </section>
        <aside class="job-detail-company"><span class="company-name">合成科技</span></aside>
        <section class="job-detail-section"><h3 class="title-item">职位描述</h3>
          <div class="job-sec-text">负责平台 API 开发与维护，要求熟悉 Python、Docker、PostgreSQL，并具备可靠的后端工程实践经验。</div>
        </section>
      </main>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    // DOM-only read: an indexed record is covered by the following API test.
    connector.setCapturedJobCandidatesProvider(() => null);
    connector.resumeReadOnly();

    await expect(connector.readJobDetail()).resolves.toMatchObject({
      external_id: "realjob001",
      source_url: "https://www.zhipin.com/job_detail/realjob001.html",
      title: "后端工程师",
      company: "合成科技",
      salary_min: 20000,
      salary_max: 30000,
      experience: "3-5年",
      education: "本科",
    });

    requiredElement(dom.window.document, ".salary").textContent = "面议";
    await expect(connector.readJobDetail()).resolves.toMatchObject({
      salary_min: null,
      salary_max: null,
    });

    // One location container and separate, unordered metadata leaves.
    const primary = requiredElement(dom.window.document, ".job-primary");
    primary.innerHTML = `<div class="info-primary"><div class="name"><h1>后端工程师</h1></div>
      <span>本科</span><p class="text-desc"><a class="text-city">上海</a></p>
      <span>3-5年</span><span hidden>硕士</span></div>`;
    await expect(connector.readJobDetail()).resolves.toMatchObject({
      location: "上海", experience: "3-5年", education: "本科",
    });
    requiredElement(dom.window.document, ".info-primary").insertAdjacentHTML(
      "beforeend", "<span>硕士</span>",
    );
    dom.window.document.body.insertAdjacentHTML(
      "beforeend", '<aside><span data-field="education">硕士</span></aside>',
    );
    await expect(connector.readJobDetail()).rejects.toThrow("detail_missing:edu");
  });

  it("corroborates a disclosed employer only with the exact card, visible heading, path and published page title", async () => {
    const id = "synthjob001", company = "合成公司", title = "平台工程师";
    const source_url = "https://www.zhipin.com/job_detail/" + id + ".html";
    const dom = new JSDOM(`<!doctype html><title>「平台工程师招聘」_合成公司招聘-BOSS直聘</title>
      <main class="job-detail"><section class="job-primary"><h1>平台工程师</h1>
      <span class="text-desc">上海</span><span class="text-desc">3年</span><span class="text-desc">本科</span></section>
      <section class="job-detail-section"><h3>职位描述</h3><div class="job-sec-text">维护服务</div></section>
      <section class="more-job-section"><aside class="job-detail-company"><span class="company-name">其他公司</span></aside></section></main>`, {
        url: "http://127.0.0.1:19002/job_detail/" + id + ".html", runScripts: "outside-only",
    });
    const { connector } = productionConnectorForDom(dom, dom.window.location.href);
    connector.setCapturedJobCandidatesProvider(() => null);
    connector.resumeReadOnly();
    const card = { external_id: id, source_url, title, company };
    const read = () => connector.readJobDetail(undefined, card);
    await expect(read()).resolves.toMatchObject({ company, title, external_id:id });
    await expect(connector.readJobDetail()).rejects.toThrow("detail_missing:company:card_missing");
    await expect(connector.readJobDetail(undefined,{...card, external_id:"anotherjob"})).rejects.toThrow("search_detail_identity_mismatch");
    await expect(connector.readJobDetail(undefined,{...card, title:"工程师"})).rejects.toThrow("detail_missing:company:card_title");
    dom.window.document.title = "「平台工程师招聘」_合成公司二部招聘-BOSS直聘";
    await expect(read()).rejects.toThrow("detail_missing:company:titled_employer");
    dom.window.document.title = "「平台工程师招聘」_合成公司招聘-BOSS直聘";
    dom.window.document.title = "BOSS直聘";
    await expect(read()).rejects.toThrow("detail_missing:company:title_not_ready");
    dom.window.document.title = "「别的岗位招聘」_合成公司招聘-BOSS直聘";
    await expect(read()).rejects.toThrow("detail_missing:company:titled_job");
    dom.window.document.title = "「平台工程师招聘」_合成公司招聘-BOSS直聘";
    const header = requiredElement(dom.window.document, "h1");
    header.textContent = "其他工程师";
    await expect(read()).rejects.toThrow("detail_missing:company:card_title");
    header.textContent = title;
    dom.window.document.body.insertAdjacentHTML("beforeend", '<aside class="job-detail-company"><span class="company-name">冲突公司</span></aside>');
    await expect(read()).rejects.toThrow("detail_missing:company:sidebar_conflict");
    dom.window.close();
  });

  it("retains unknown optional requirements only for a verified search card with a readable JD", async () => {
    const id = "synthjob004", company = "合成品牌", title = "平台工程师";
    const path = "/job_detail/" + id + ".html";
    const dom = new JSDOM(`<!doctype html><title>「平台工程师招聘」_合成品牌招聘-BOSS直聘</title>
      <main class="job-detail"><div class="job-primary"><div class="info-primary">
      <h1>平台工程师</h1><span class="text-city">上海</span></div></div>
      <aside class="job-detail-company"><span class="company-name">合成品牌</span></aside>
      <section class="job-detail-section"><span>职位描述</span><div class="job-sec-text">维护平台服务并编写测试。</div></section>
      <section class="job-detail-section"><aside class="job-detail-company"><h3>公司介绍</h3><div class="job-sec-text">公司简介不是岗位正文。</div></aside></section>
      <section class="job-detail-section"><div class="more-job-section"><span>职位描述</span><div class="job-sec-text">别的岗位。</div></div></section></main>`,
      {url: "http://127.0.0.1:19002" + path, runScripts: "outside-only"});
    const {connector} = productionConnectorForDom(dom, dom.window.location.href);
    connector.resumeReadOnly();
    connector.setCapturedJobCandidatesProvider(() => [{job_id:id, security_id:"synthetic-index-id-0000001", title, company}]);
    const fetchMock = vi.fn(() => { throw new Error("unexpected_request"); });
    Object.defineProperty(dom.window, "fetch", {value:fetchMock});
    const card = {external_id:id, source_url:"https://www.zhipin.com" + path, title, company};
    const read = () => connector.readJobDetail(undefined, card);
    await expect(read()).resolves.toMatchObject({title, company, location:"上海", jd_text:"维护平台服务并编写测试。", experience:null, education:null});
    await expect(connector.readJobDetail()).rejects.toThrow("detail_missing:exp.edu");
    requiredElement(dom.window.document, ".job-sec-text").remove();
    await expect(read()).rejects.toThrow("detail_description_incomplete");
    expect(fetchMock).not.toHaveBeenCalled();
    dom.window.close();
  });

  it("reads the single visible description before the peer salary heading and never guesses an unlabelled split", async () => {
    const id = "synthjob005", company = "合成品牌", title = "工程师", path = "/job_detail/" + id + ".html";
    const dom = new JSDOM(`<!doctype html><title>「工程师招聘」_合成品牌招聘-BOSS直聘</title>
      <main class="job-detail"><div class="job-primary"><div class="info-primary"><h1>工程师</h1>
      <span class="text-city">上海</span></div></div><aside class="job-detail-company"><span class="company-name">合成品牌</span></aside>
      <section class="job-detail-section"><h3>职位描述</h3><div class="job-keyword-list">技术</div>
      <div class="job-sec-text">维护平台服务<br>并编写测试。</div><div role="heading" aria-level="3">薪资详情</div>
      <div class="job-sec-text">薪资构成，不是岗位职责。</div></section>
      <section class="job-detail-section"><div class="job-detail-company company-info-box"><h3>公司介绍</h3><div class="job-sec-text">企业简介。</div></div></section></main>`,
      {url:"http://127.0.0.1:19002" + path, runScripts:"outside-only"});
    const {connector} = productionConnectorForDom(dom,dom.window.location.href);
    connector.resumeReadOnly(); connector.setCapturedJobCandidatesProvider(() => null);
    const card = {external_id:id, source_url:"https://www.zhipin.com"+path, title, company};
    const read = () => connector.readJobDetail(undefined,card);
    const rendered = "维护平台服务\n并编写测试。";
    Object.defineProperty(requiredElement(dom.window.document, ".job-sec-text"), "innerText", {value:rendered});
    await expect(read()).resolves.toMatchObject({jd_text:rendered, experience:null});
    requiredElement(dom.window.document, "[role=heading]").removeAttribute("role");
    await expect(read()).rejects.toThrow("detail_description_incomplete");
    const section = requiredElement(dom.window.document, ".job-detail-section");
    const probe = () => dom.window.eval(createBossReadOnlyValueProbeScript(dom.window.location.origin, null, null, true));
    for (const tag of ["h3", "span"]) {
      section.innerHTML = `<div><${tag}>职位描述</${tag}></div><div><${tag}>薪资详情</${tag}><div class="job-sec-text">这一段只属于薪资。</div></div>`;
      await expect(read()).rejects.toThrow("detail_description_incomplete");
      expect(await probe()).toMatchObject({detail:{selected_description_count:0, api_request_count:0}});
      section.firstElementChild!.insertAdjacentHTML("beforeend", '<div class="job-sec-text">这里是岗位职责。</div>');
      await expect(read()).resolves.toMatchObject({jd_text:"这里是岗位职责。"});
      expect(await probe()).toMatchObject({detail:{selected_description_count:1, selected_description_length:"这里是岗位职责。".length}});
    }
    dom.window.close();
  });

  it("distinguishes a labelled registration name from the disclosed brand without overlooking conflicts", async () => {
    const origin = "http://127.0.0.1:19002", id = "synthjob002", title = "平台工程师", company = "合成品牌";
    const path = "/job_detail/" + id + ".html", description = "公开岗位的独立可见正文，应当逐项评估需求、编写程序并开展测试、维护系统，以及与团队协作交付软件。";
    const dom = new JSDOM(`<!doctype html><title>「平台工程师招聘」_合成品牌招聘-BOSS直聘</title>
      <main class="job-detail"><section class="job-primary"><h1>平台工程师</h1>
      <span class="text-desc">上海</span><span class="text-desc">3年</span><span class="text-desc">本科</span></section>
      <aside class="job-detail-company"><h3>工商信息</h3><ul class="level-list"><li class="company-name"><span>公司名称</span><span>合成登记名称</span></li></ul></aside>
      <section class="job-detail-section"><h3>职位描述</h3><div class="job-sec-text">${description}</div></section></main>`, {
      url: origin + path, runScripts: "outside-only",
    });
    let responseJd = description, responseBrand = company;
    const fetchMock = vi.fn(async () => ({
      ok: true, headers: { get: () => "application/json" },
      json: async () => ({code: 0, zpData: { jobInfo: {jobName: title, postDescription: responseJd}, brandComInfo: {brandName: responseBrand} }}),
    }));
    Object.defineProperty(dom.window, "fetch", { value: fetchMock });
    const { connector } = productionConnectorForDom(dom, dom.window.location.href);
    connector.resumeReadOnly();
    const card = {external_id: id, source_url: "https://www.zhipin.com" + path, title, company};
    const read = () => connector.readJobDetail(undefined, card);
    await expect(read()).resolves.toMatchObject({company, jd_text: description});
    await expect(connector.readJobDetail()).rejects.toThrow("detail_missing:company:card_missing");
    const publishHeader = requiredElement(dom.window.document, "aside h3");
    publishHeader.textContent = "公司介绍";
    await expect(read()).rejects.toThrow("detail_missing:company:sidebar_conflict");
    publishHeader.textContent = "工商信息";
    const label = requiredElement(dom.window.document, ".company-name span");
    label.textContent = "招聘公司";
    await expect(read()).rejects.toThrow("detail_missing:company:sidebar_conflict");
    label.textContent = "公司名称";
    const probe = await dom.window.eval(createBossReadOnlyValueProbeScript(origin, null, {id,path,title,company},true));
    expect(probe).toMatchObject({detail:{visible_employer_reason:"registration_not_brand", api_request_count:0}});
    expect(fetchMock).not.toHaveBeenCalled();
    connector.setCapturedJobCandidatesProvider(() => [{job_id:id, security_id:"synthetic-index-id-0000001", title, company}]);
    await expect(read()).resolves.toMatchObject({company, jd_text:description});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    responseJd = "其他岗位的完整正文".repeat(8);
    await expect(read()).rejects.toThrow("detail_api_job_id_mismatch");
    responseJd = description;
    responseBrand = "另一品牌";
    await expect(read()).rejects.toThrow("detail_api_job_id_mismatch");
    dom.window.close();
  });

  it("requires the full independently labelled description for a displayed brand when the response omits its job id", async () => {
    const origin = "http://127.0.0.1:19002", id = "synthjob006", title = "合成岗位", company = "合成品牌";
    const description = "Synthetic responsibility with a long common prefix shared by both jobs. Primary team.";
    const dom = new JSDOM(`<main class="job-detail"><section class="job-primary"><h1>${title}</h1>
      <i class="salary">20-30K</i><i class="text-desc">上海</i><i class="text-desc">3年</i><i class="text-desc">本科</i></section>
      <aside class="job-detail-company"><span class="company-name">${company}</span></aside>
      <section class="job-detail-section"><h3>职位描述</h3><div class="job-sec-text">${description}</div></section></main>`,
      { url: origin + "/job_detail/" + id + ".html", runScripts:"outside-only" });
    let remote = description.replace("Primary team", "Primary  team"), responseId: string | undefined;
    const fetchMock = vi.fn(async () => ({ok:true, headers:{get:() => "application/json"}, json: async () => ({
      code:0, zpData:{jobInfo:{jobName:title, encryptJobId:responseId, postDescription:remote}, brandComInfo:{brandName:company}},
    })}));
    Object.defineProperty(dom.window, "fetch", {value:fetchMock});
    const access = {job_id:id, security_id:"synthetic-index-id-0000001",title,company};
    const {connector} = productionConnectorForDom(dom,dom.window.location.href);
    connector.resumeReadOnly();
    connector.setCapturedJobCandidatesProvider(() => [access]);
    const read = () => connector.readJobDetail();
    const probe = async () => ((await dom.window.eval(createBossReadOnlyValueProbeScript(origin, access))) as BossReadOnlyValueProbe).detail;
    await expect(read()).resolves.toMatchObject({jd_text:remote});
    expect(await probe()).toMatchObject({api_id_match:"missing", api_title_match:"matched", api_company_match:"matched",
      api_description_match:"matched", api_identity_match_count:1});
    remote = description.replace("Primary", "Another");
    await expect(read()).rejects.toThrow("detail_api_job_id_mismatch");
    expect(await probe()).toMatchObject({api_description_match:"mismatch", api_identity_match_count:0});
    remote = description;
    responseId = "wrongjob001";
    await expect(read()).rejects.toThrow("detail_api_job_id_mismatch");
    expect(await probe()).toMatchObject({api_id_match:"mismatch", api_description_match:"not_checked", api_identity_match_count:0});
    responseId = undefined;
    requiredElement(dom.window.document, ".job-detail-section h3").remove();
    await expect(read()).rejects.toThrow("detail_api_job_id_mismatch");
    expect(await probe()).toMatchObject({api_description_match:"missing", api_identity_match_count:0});
    dom.window.close();
  });

  it("reads the indexed detail once even when the page already has a complete JD", async () => {
    const apiDescription =
      "负责平台后端服务设计、开发与维护，要求熟悉 Python、Docker、PostgreSQL，并具备完整的软件工程实践经验。";
    const dom = new JSDOM(
      `<!doctype html><main class="job-detail">
        <section class="job-primary">
          <div class="name"><h1>后端工程师</h1></div>
          <span class="salary">20-30K</span>
          <span class="text-desc">上海</span><span class="text-desc">3-5年</span><span class="text-desc">本科</span>
        </section>
        <aside class="job-detail-company"><span class="company-name">合成科技</span></aside>
        <section class="job-detail-section"><h3 class="title-item">职位描述</h3>
          <div class="job-sec-text">负责岗位平台后端服务的日常维护，并与团队一起开展接口开发、数据质量检查、发布验证和线上故障分析。</div>
        </section>
      </main>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        headers: { get: () => "application/json" },
        json: () =>
          Promise.resolve({
            code: 0,
            zpData: {
              jobInfo: {
                encryptJobId: "realjob001",
                jobName: "后端工程师",
                postDescription: apiDescription,
              },
            },
          }),
      }),
    );
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: fetchMock,
    });
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.setCapturedJobCandidatesProvider(() => [
      {
        job_id: "realjob001",
        security_id: "synthetic-security-id-0001",
        title: "后端工程师",
        company: "合成科技",
      },
    ]);
    connector.resumeReadOnly();

    await expect(connector.readJobDetail()).resolves.toMatchObject({
      jd_text: apiDescription,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("uses an exact job id and title when the API brand differs from the visible legal company", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="job-detail">
        <section class="job-primary">
          <div class="name"><h1>后端工程师</h1></div>
          <span class="salary">20-30K</span>
          <span class="text-desc">上海</span><span class="text-desc">3-5年</span><span class="text-desc">本科</span>
        </section>
        <aside class="job-detail-company"><span class="company-name">合成信息服务有限公司</span></aside>
        <section class="job-detail-section"><div class="job-sec-text">第一段页面摘要。</div></section>
        <section class="job-detail-section"><div class="job-sec-text">第二段页面摘要。</div></section>
      </main>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    Object.defineProperty(dom.window, "fetch", {
      configurable: true,
      value: vi.fn(() =>
        Promise.resolve({
          ok: true,
          headers: { get: () => "application/json" },
          json: () =>
            Promise.resolve({
              code: 0,
              zpData: {
                jobInfo: {
                  encryptJobId: "realjob001",
                  jobName: "后端工程师",
                  postDescription:
                    "负责平台 API 开发与维护，熟悉 Python、Docker、PostgreSQL，并具备完整的软件工程实践经验。",
                },
                brandComInfo: { brandName: "完全不同的品牌名" },
              },
            }),
        }),
      ),
    });
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.setCapturedJobCandidatesProvider(() => [
      {
        job_id: "realjob001",
        security_id: "synthetic-security-id-0001",
        title: "后端工程师",
        company: "合成品牌",
      },
    ]);
    connector.resumeReadOnly();

    await expect(connector.readJobDetail()).resolves.toMatchObject({
      external_id: "realjob001",
      company: "合成信息服务有限公司",
      title: "后端工程师",
    });
  });

  it("maps production conversation values to the previously synced detail", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="chat-container">
        <span class="position-name">后端工程师</span>
        <div class="chat-user"><span class="name-text">合成招聘者</span></div>
        <div class="chat-user"><span class="name-text">重复渲染的其他名称</span></div>
        <div class="friend-content"><span class="name-text">侧栏中的其他招聘者</span></div>
        <div class="message-item item-friend" data-mid="real-message-1"><span class="message-content">你好，可以沟通吗？</span><span class="time">2026-08-23T12:00:00Z</span></div>
        <div class="item-time">2026-08-23T12:01:00Z</div>
        <div class="message-item item-myself" data-mid="real-message-2"><div class="message-content"><i class="message-status status-delivery">送达</i><p><span class="text-content">可以。</span></p></div></div>
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/chat",
        runScripts: "outside-only",
      },
    );
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resumeReadOnly();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "后端工程师",
    };

    await expect(connector.syncVisibleMessages(expected)).resolves.toEqual([
      expect.objectContaining({
        external_message_id: "real-message-1",
        direction: "inbound",
        body: "你好，可以沟通吗？",
        position_id: expected.position_id,
        external_thread_id: expected.external_thread_id,
      }),
      expect.objectContaining({
        external_message_id: "real-message-2",
        direction: "outbound",
        body: "可以。",
        platform_time: "2026-08-23T12:01:00.000Z",
      }),
    ]);
  });

  it("reads an actionable conversation overlay from the previously synced detail route", async () => {
    const dom = new JSDOM(
      `<!doctype html>
      <main class="job-detail"><h1>后端工程师</h1></main>
      <aside class="startchat-dialog">
        <div class="item-time">2026-08-24T00:00:00Z</div>
        <div class="message-item left" data-mid="overlay-message-1">
          <span class="text">你好，可以沟通吗？</span>
        </div>
        <div class="edit-area" contenteditable="true"></div>
      </aside>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resumeReadOnly();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "后端工程师",
    };

    await expect(connector.detectCapability()).resolves.toMatchObject({
      kind: "conversation",
      reason: "unique_conversation_overlay_root",
    });
    await expect(connector.syncVisibleMessages(expected)).resolves.toEqual([
      expect.objectContaining({
        external_message_id: "overlay-message-1",
        external_thread_id: "realjob001",
        position_id: expected.position_id,
      }),
    ]);

    requiredElement(dom.window.document, ".message-item").remove();
    await expect(connector.syncVisibleMessages(expected)).resolves.toEqual([]);

    requiredElement(
      dom.window.document,
      ".startchat-dialog",
    ).insertAdjacentHTML(
      "afterbegin",
      '<div class="message-item left"><span class="text">尚未发送的沟通预览</span></div>',
    );
    await expect(connector.syncVisibleMessages(expected)).resolves.toEqual([]);

    await expect(
      connector.syncVisibleMessages({
        ...expected,
        external_thread_id: "another-job",
      }),
    ).rejects.toThrow("conversation_detail_identity_mismatch");
  });

  it("opens the real detail overlay with a native click and confirms one stable outbound message", async () => {
    const dom = new JSDOM(
      `<!doctype html>
      <main class="job-detail">
        <section class="job-primary"><div class="name"><h1>后端工程师</h1><span class="salary">20-30K</span></div></section>
        <button class="op-btn-chat" type="button">立即沟通</button>
      </main>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    const contact = requiredButton(dom.window.document, ".op-btn-chat");
    Object.defineProperty(contact, "getBoundingClientRect", {
      value: () => ({ x: 10, y: 20, width: 100, height: 30 }),
    });
    contact.addEventListener("click", () => {
      dom.window.history.replaceState({}, "", "/web/geek/chat");
      const overlay = dom.window.document.createElement("aside");
      overlay.className = "startchat-dialog";
      overlay.innerHTML = `<span class="position-name">后端工程师</span><div class="message-item right"><span class="text">尚未发送的沟通预览</span></div><div class="chat-input" contenteditable="true"></div><button class="send-message" type="button">发送</button>`;
      dom.window.document.body.append(overlay);
      const send = requiredButton(dom.window.document, ".send-message");
      const editor = requiredElement(
        dom.window.document,
        ".chat-input",
      ) as HTMLElement;
      send.disabled = true;
      editor.addEventListener("input", () => {
        send.disabled = !editor.textContent.trim();
      });
      Object.defineProperty(send, "getBoundingClientRect", {
        value: () => ({ x: 30, y: 40, width: 80, height: 30 }),
      });
      send.addEventListener("click", () => {
        const record = dom.window.document.createElement("div");
        record.className = "message-item right";
        record.setAttribute("data-mid", "real-outbound-001");
        record.innerHTML = `<span class="text"></span><span class="time">2026-08-24T01:00:00Z</span>`;
        const body = record.querySelector(".text");
        if (!body) throw new Error("synthetic_outbound_body_missing");
        body.textContent = editor.textContent;
        overlay.prepend(record);
        editor.textContent = "";
      });
    });

    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "后端工程师",
    };

    await expect(
      connector.openConversation(
        "https://www.zhipin.com/job_detail/realjob001.html",
        expected,
      ),
    ).resolves.toEqual(expected);
    await expect(
      connector.sendText("你好，想进一步了解岗位。", expected),
    ).resolves.toEqual({
      status: "succeeded",
      resultCode: "message_visible",
    });
    await expect(
      connector.inspectOutboundTextEvidence(
        expected,
        "你好，想进一步了解岗位。",
      ),
    ).resolves.toEqual({
      outboundCount: 2,
      exactMatchCount: 1,
      stableExactMatchCount: 1,
    });
    await expect(connector.syncVisibleMessages(expected)).resolves.toEqual([
      expect.objectContaining({
        external_message_id: "real-outbound-001",
        direction: "outbound",
        body: "你好，想进一步了解岗位。",
      }),
    ]);
  });

  it("waits through a transient empty DOM after the native contact click", async () => {
    const dom = new JSDOM(
      `<!doctype html>
      <main class="job-detail">
        <section class="job-primary"><div class="name"><h1>后端工程师</h1></div></section>
        <button class="op-btn-chat" type="button">立即沟通</button>
      </main>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    const detail = requiredElement(dom.window.document, ".job-detail");
    const contact = requiredButton(dom.window.document, ".op-btn-chat");
    Object.defineProperty(contact, "getBoundingClientRect", {
      value: () => ({ x: 10, y: 20, width: 100, height: 30 }),
    });
    contact.addEventListener("click", () => {
      detail.remove();
      setTimeout(() => {
        dom.window.document.body.append(detail);
        const overlay = dom.window.document.createElement("aside");
        overlay.className = "startchat-dialog";
        overlay.innerHTML = `<div class="edit-area" contenteditable="true"></div><button class="send-message" type="button">发送</button>`;
        dom.window.document.body.append(overlay);
      }, 20);
    });
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "后端工程师",
    };

    await expect(
      connector.openConversation(
        "https://www.zhipin.com/job_detail/realjob001.html",
        expected,
      ),
    ).resolves.toEqual(expected);
  });

  it("selects one existing conversation by company and position without touching a contact control", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="chat-container">
        <aside class="chat-list">
          <div class="chat-list-item target-row">
            <span class="company-label">目标公司</span>
            <span class="job-label">高级电商美工</span>
          </div>
        </aside>
        <section class="conversation-main">
          <span class="position-name">其他岗位</span>
          <div class="chat-input" contenteditable="true"></div>
          <button class="send-message" type="button">发送</button>
        </section>
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/chat",
        runScripts: "outside-only",
      },
    );
    const row = requiredElement(dom.window.document, ".target-row");
    Object.defineProperty(row, "getBoundingClientRect", {
      value: () => ({ x: 10, y: 20, width: 180, height: 60 }),
    });
    const selected = vi.fn(() => {
      requiredElement(dom.window.document, ".position-name").textContent =
        "高级电商美工";
    });
    row.addEventListener("click", selected);
    const contact = vi.fn();
    dom.window.document.addEventListener("click", (event) => {
      if ((event.target as Element).matches(".op-btn-chat")) contact();
    });
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "高级电商美工",
      company_name: "公司名称目标公司",
    };

    await expect(connector.openExistingConversation(expected)).resolves.toEqual(
      expected,
    );
    expect(selected).toHaveBeenCalledOnce();
    expect(contact).not.toHaveBeenCalled();
  });

  it("filters the chat list before selecting an existing off-screen conversation", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="chat-container">
        <aside class="chat-list">
          <input class="boss-search-input" type="text" placeholder="搜索联系人" />
          <div class="chat-list-item target-row" hidden>
            <div class="text">
              <span class="company-label">格美服饰</span>
              <span class="job-label">高级电商美工</span>
            </div>
          </div>
        </aside>
        <section class="conversation-main">
          <span class="position-name">其他岗位</span>
          <div class="chat-input" contenteditable="true"></div>
          <button class="send-message" type="button">发送</button>
        </section>
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/chat",
        runScripts: "outside-only",
      },
    );
    const row = requiredElement(
      dom.window.document,
      ".target-row",
    ) as HTMLElement;
    const root = requiredElement(
      dom.window.document,
      ".chat-container",
    ) as HTMLElement;
    const search = requiredElement(
      dom.window.document,
      ".boss-search-input",
    ) as HTMLInputElement;
    search.addEventListener("input", () => {
      const matches = search.value.includes("奎文区格美服饰服装店");
      row.hidden = !matches;
      if (matches) {
        dom.window.document.body.append(row);
        root.hidden = true;
      }
    });
    Object.defineProperty(row, "getBoundingClientRect", {
      value: () => ({ x: 10, y: 20, width: 180, height: 60 }),
    });
    Object.defineProperty(
      requiredElement(dom.window.document, ".target-row .text"),
      "getBoundingClientRect",
      {
        value: () => ({ x: 20, y: 25, width: 160, height: 50 }),
      },
    );
    const selected = vi.fn(() => {
      root.hidden = false;
      requiredElement(dom.window.document, ".position-name").textContent =
        "高级电商美工";
    });
    row.addEventListener("click", selected);
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "高级电商美工",
      company_name: "奎文区格美服饰服装店",
    };

    await expect(connector.openExistingConversation(expected)).resolves.toEqual(
      expected,
    );
    expect(search.value).toBe("奎文区格美服饰服装店");
    expect(selected).toHaveBeenCalledOnce();
  });

  it("clicks the visible send button once and tolerates duplicate baseline DOM ids", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="chat-container">
        <span class="position-name">高级电商美工</span>
        <div class="message-item right" data-mid="baseline-001"><span class="text">旧消息</span></div>
        <div class="message-item right" data-mid="baseline-001"><span class="text">旧消息的重复 DOM</span></div>
        <div class="chat-input" contenteditable="true"></div>
        <button class="send-message" type="button">发送</button>
        <span>按Enter键发送，按Ctrl+Enter键换行</span>
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/chat",
        runScripts: "outside-only",
      },
    );
    const button = requiredButton(dom.window.document, ".send-message");
    Object.defineProperty(button, "getBoundingClientRect", {
      value: () => ({ x: 30, y: 40, width: 80, height: 30 }),
    });
    const editorComponent = {
      $options: { name: "Editor" },
      $parent: null,
      get enableSubmit(): boolean {
        return componentReady;
      },
      getInputText: (): string => editor.textContent.trim(),
      _observerCallbackImpl: (): void => {
        componentReady = Boolean(editor.textContent.trim());
      },
      sendText: (): void => {
        if (!componentReady) return;
        const record = dom.window.document.createElement("div");
        record.className = "message-item right";
        record.setAttribute("data-mid", "sent-by-button-001");
        record.innerHTML = `<div class="message-content"><i class="message-status status-delivery">送达</i><p><span class="text-content"></span></p></div>`;
        const body = record.querySelector(".text-content");
        if (!body) throw new Error("synthetic_outbound_body_missing");
        body.textContent = editor.textContent;
        dom.window.document.querySelector(".chat-container")?.prepend(record);
        editor.textContent = "";
      },
    };
    const buttonClick = vi.fn(() => {
      editorComponent.sendText();
    });
    button.addEventListener("click", buttonClick);
    const editor = requiredElement(
      dom.window.document,
      ".chat-input",
    ) as HTMLElement;
    let componentReady = false;
    Object.defineProperty(editor, "__vue__", {
      configurable: true,
      value: editorComponent,
    });
    editor.addEventListener("input", () => {
      setTimeout(() => {
        componentReady = true;
      }, 750);
    });
    const { connector, inputEvents, showCalls } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "高级电商美工",
      company_name: "目标公司",
    };

    await expect(
      connector.sendText("这是唯一批准正文", expected),
    ).resolves.toEqual({
      status: "succeeded",
      resultCode: "message_visible",
    });
    expect(buttonClick).toHaveBeenCalledOnce();
    expect(showCalls()).toBe(1);
    expect(inputEvents).toEqual([]);
  });

  it("confirms an id-less production message only after it survives a chat reload", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="chat-container">
        <span class="position-name">高级电商美工</span>
        <div class="message-item right"><span class="text">旧消息</span></div>
        <div class="chat-input" contenteditable="true"></div>
        <button class="send-message" type="button">发送</button>
        <span>按Enter键发送，按Ctrl+Enter键换行</span>
      </main>`,
      {
        url: "http://127.0.0.1:19002/web/geek/chat",
        runScripts: "outside-only",
      },
    );
    const button = requiredButton(dom.window.document, ".send-message");
    Object.defineProperty(button, "getBoundingClientRect", {
      value: () => ({ x: 30, y: 40, width: 80, height: 30 }),
    });
    const editor = requiredElement(
      dom.window.document,
      ".chat-input",
    ) as HTMLElement;
    button.addEventListener("click", () => {
      const record = dom.window.document.createElement("div");
      record.className = "message-item right";
      record.innerHTML = `<span class="text"></span>`;
      const body = record.querySelector(".text");
      if (!body) throw new Error("synthetic_outbound_body_missing");
      body.textContent = editor.textContent;
      dom.window.document.querySelector(".chat-container")?.prepend(record);
      editor.textContent = "";
    });
    const { connector, loadedUrls } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();
    const expected: ConversationContext = {
      position_id: "00000000-0000-4000-8000-000000000001",
      external_thread_id: "realjob001",
      position_title: "高级电商美工",
      company_name: "目标公司",
    };

    await expect(
      connector.sendText("持久化后才确认", expected),
    ).resolves.toEqual({
      status: "succeeded",
      resultCode: "message_persisted",
    });
    expect(loadedUrls).toContain("http://127.0.0.1:19002/web/geek/chat");
  });

  it("does not click the real contact control when the approved position title changed", async () => {
    const dom = new JSDOM(
      `<!doctype html><main class="job-detail"><section class="job-primary"><div class="name"><h1>后端工程师</h1></div></section><button class="op-btn-chat" type="button">立即沟通</button></main>`,
      {
        url: "http://127.0.0.1:19002/job_detail/realjob001.html",
        runScripts: "outside-only",
      },
    );
    const contact = requiredButton(dom.window.document, ".op-btn-chat");
    Object.defineProperty(contact, "getBoundingClientRect", {
      value: () => ({ x: 10, y: 20, width: 100, height: 30 }),
    });
    const click = vi.fn();
    contact.addEventListener("click", click);
    const { connector } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resume();

    await expect(
      connector.openConversation(
        "https://www.zhipin.com/job_detail/realjob001.html",
        {
          position_id: "00000000-0000-4000-8000-000000000001",
          external_thread_id: "realjob001",
          position_title: "已经变化的岗位标题",
        },
      ),
    ).rejects.toThrow("contact_position_identity_mismatch");
    expect(click).not.toHaveBeenCalled();
  });

  it("blocks every write method while production reading is enabled", async () => {
    const dom = fixture(
      "conversation",
      "http://127.0.0.1:19002/web/chat/index",
      "outside-only",
    );
    const { connector, loadedUrls } = productionConnectorForDom(
      dom,
      dom.window.location.href,
    );
    connector.resumeReadOnly();

    await expect(
      connector.openConversation("synthetic-thread-001"),
    ).rejects.toThrow("connector_readonly");
    await expect(
      connector.sendText("不得发送", conversationContext),
    ).rejects.toThrow("connector_readonly");
    await expect(
      connector.sendFile("C:\\synthetic\\resume.pdf", conversationContext),
    ).rejects.toThrow("connector_readonly");
    expect(loadedUrls).toEqual([]);
  });
});
