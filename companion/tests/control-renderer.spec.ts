import { readFileSync } from "node:fs";
import path from "node:path";
import { Script } from "node:vm";

import { JSDOM } from "jsdom";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

interface ControlStatus {
  paired: boolean;
  stopped: boolean;
  connectorState: string;
  backendState: string;
  readOnlyMode: boolean;
}

interface ControlBridge {
  status(): Promise<ControlStatus>;
  pair(code: string): Promise<void>;
  openBossReadOnly(): Promise<void>;
  inspectBossReadOnly(): Promise<{
    pageHint: "search";
    pathPattern: string;
    reportPath: string;
    adapterReady: boolean;
    adapterReason: string;
    valueReady: boolean;
    valueReason: string;
    capturedAt: string;
  }>;
  syncBossReadOnly(): Promise<{
    pageHint: "search" | "detail" | "conversation";
    recordsRead: number;
    recordsSynced: number;
    status: "indexed" | "synced";
  }>;
  openBoss(): Promise<void>;
  takeOver(): Promise<void>;
  clearSession(): Promise<void>;
  emergencyStop(): Promise<void>;
  openWeb(): Promise<void>;
  setAutostart(enabled: boolean): Promise<void>;
}

type InspectionResult = Awaited<
  ReturnType<ControlBridge["inspectBossReadOnly"]>
>;

const companionRoot = path.resolve(__dirname, "..");
let compiledControlRenderer: string | null = null;

function compileControlRenderer(): string {
  if (compiledControlRenderer) return compiledControlRenderer;
  const configPath = path.join(companionRoot, "tsconfig.json");
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        );
      },
    },
  );
  if (!parsed) throw new Error("control_tsconfig_unreadable");
  expect(parsed.options.moduleDetection).toBe(ts.ModuleDetectionKind.Legacy);

  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: false },
  });
  let renderer = "";
  const result = program.emit(undefined, (fileName, content) => {
    if (fileName.replaceAll("\\", "/").endsWith("dist/src/control.js")) {
      renderer = content;
    }
  });
  const diagnostics = [
    ...ts.getPreEmitDiagnostics(program),
    ...result.diagnostics,
  ];
  if (diagnostics.length > 0) {
    throw new Error(
      diagnostics
        .map((item) => ts.flattenDiagnosticMessageText(item.messageText, "\n"))
        .join("\n"),
    );
  }
  if (!renderer) throw new Error("control_renderer_not_emitted");
  compiledControlRenderer = renderer;
  return renderer;
}

function createControlDocument(bridge: ControlBridge): JSDOM {
  const html = readFileSync(
    path.join(companionRoot, "src", "control.html"),
    "utf8",
  );
  const dom = new JSDOM(html, {
    runScripts: "outside-only",
    url: "file:///synthetic-jobpilot/src/control.html",
  });
  Object.defineProperty(dom.window, "jobpilot", { value: bridge });
  dom.window.setInterval = (() => 1) as typeof dom.window.setInterval;
  return dom;
}

async function flushAsyncHandlers(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function bridgeWithStatus(state: { paired: boolean }): {
  bridge: ControlBridge;
  pair: ReturnType<typeof vi.fn>;
  openBossReadOnly: ReturnType<typeof vi.fn>;
  inspectBossReadOnly: ReturnType<typeof vi.fn>;
  syncBossReadOnly: ReturnType<typeof vi.fn>;
} {
  const pair = vi.fn(() => {
    state.paired = true;
    return Promise.resolve();
  });
  const openBossReadOnly = vi.fn(() => Promise.resolve());
  const inspectBossReadOnly = vi.fn(() =>
    Promise.resolve({
      pageHint: "search" as const,
      pathPattern: "/web/geek/job",
      reportPath: "C:\\synthetic\\boss-readonly-diagnostic.json",
      adapterReady: true,
      adapterReason: "search_structure_ready",
      valueReady: true,
      valueReason: "search_values_ready",
      capturedAt: "2026-08-23T11:54:40.000Z",
    }),
  );
  const syncBossReadOnly = vi.fn(() =>
    Promise.resolve({
      pageHint: "search" as const,
      recordsRead: 15,
      recordsSynced: 0,
      status: "indexed" as const,
    }),
  );
  return {
    pair,
    openBossReadOnly,
    inspectBossReadOnly,
    syncBossReadOnly,
    bridge: {
      status: vi.fn(() =>
        Promise.resolve({
          paired: state.paired,
          stopped: true,
          connectorState: "disabled",
          backendState: state.paired ? "已配对" : "未连接",
          readOnlyMode: false,
        }),
      ),
      pair,
      openBossReadOnly,
      inspectBossReadOnly,
      syncBossReadOnly,
      openBoss: vi.fn(() => Promise.resolve()),
      takeOver: vi.fn(() => Promise.resolve()),
      clearSession: vi.fn(() => Promise.resolve()),
      emergencyStop: vi.fn(() => Promise.resolve()),
      openWeb: vi.fn(() => Promise.resolve()),
      setAutostart: vi.fn(() => Promise.resolve()),
    },
  };
}

describe("Companion control renderer", () => {
  it("emits a browser script without CommonJS globals", () => {
    const renderer = compileControlRenderer();

    expect(renderer).not.toMatch(/\bexports\b/u);
    expect(renderer).not.toMatch(/\bmodule\b/u);
    expect(renderer).not.toMatch(/\brequire\s*\(/u);
    expect(() => new Script(renderer)).not.toThrow();
  });

  it("initializes status through the preload bridge and pairs through IPC", async () => {
    const state = { paired: false };
    const { bridge, pair } = bridgeWithStatus(state);
    const dom = createControlDocument(bridge);

    dom.window.eval(compileControlRenderer());
    await flushAsyncHandlers();
    expect(dom.window.document.querySelector("#status")?.textContent).toContain(
      "未配对",
    );

    const input =
      dom.window.document.querySelector<HTMLInputElement>("#pairing-code");
    const button =
      dom.window.document.querySelector<HTMLButtonElement>("#pair");
    if (!input || !button) throw new Error("control_fixture_incomplete");
    input.value = "654321";
    button.click();
    await flushAsyncHandlers();

    expect(pair).toHaveBeenCalledWith("654321");
    expect(dom.window.document.querySelector("#status")?.textContent).toContain(
      "已配对",
    );
    dom.window.close();
  });

  it("replaces the static placeholder with a diagnostic IPC failure state", async () => {
    const { bridge } = bridgeWithStatus({ paired: false });
    bridge.status = vi.fn(() =>
      Promise.reject(new Error("synthetic_ipc_failure")),
    );
    const dom = createControlDocument(bridge);

    dom.window.eval(compileControlRenderer());
    await flushAsyncHandlers();

    expect(dom.window.document.querySelector("#status")?.textContent).toBe(
      "控制平面不可用（status）",
    );
    dom.window.close();
  });

  it("opens and inspects BOSS only through the explicit read-only controls", async () => {
    const { bridge, openBossReadOnly, inspectBossReadOnly, syncBossReadOnly } =
      bridgeWithStatus({ paired: true });
    const dom = createControlDocument(bridge);

    dom.window.eval(compileControlRenderer());
    await flushAsyncHandlers();
    dom.window.document
      .querySelector<HTMLButtonElement>("#open-boss-readonly")
      ?.click();
    await flushAsyncHandlers();
    expect(openBossReadOnly).toHaveBeenCalledOnce();

    dom.window.document
      .querySelector<HTMLButtonElement>("#inspect-boss-readonly")
      ?.click();
    await flushAsyncHandlers();
    expect(inspectBossReadOnly).toHaveBeenCalledOnce();
    expect(
      dom.window.document.querySelector("#diagnostic-result")?.textContent,
    ).toContain("值解析：通过");
    expect(
      dom.window.document.querySelector("#diagnostic-result")?.textContent,
    ).toContain("检查完成：");

    dom.window.document
      .querySelector<HTMLButtonElement>("#sync-boss-readonly")
      ?.click();
    await flushAsyncHandlers();
    expect(syncBossReadOnly).toHaveBeenCalledOnce();
    expect(
      dom.window.document.querySelector("#diagnostic-result")?.textContent,
    ).toContain("15 个岗位；未写入数据库");
    dom.window.close();
  });

  it("shows immediate progress while a read-only inspection is pending", async () => {
    const { bridge } = bridgeWithStatus({ paired: true });
    let resolveInspection: (() => void) | undefined;
    bridge.inspectBossReadOnly = vi.fn(
      () =>
        new Promise<InspectionResult>((resolve) => {
          resolveInspection = () => {
            resolve({
              pageHint: "search",
              pathPattern: "/web/geek/job",
              reportPath: "C:\\synthetic\\boss-readonly-diagnostic.json",
              adapterReady: true,
              adapterReason: "search_structure_ready",
              valueReady: true,
              valueReason: "search_values_ready",
              capturedAt: "2026-08-23T11:54:40.000Z",
            });
          };
        }),
    );
    const dom = createControlDocument(bridge);
    dom.window.eval(compileControlRenderer());
    await flushAsyncHandlers();
    const button = dom.window.document.querySelector<HTMLButtonElement>(
      "#inspect-boss-readonly",
    );
    button?.click();

    expect(button?.disabled).toBe(true);
    expect(button?.textContent).toBe("检查中…");
    expect(
      dom.window.document.querySelector("#diagnostic-result")?.textContent,
    ).toBe("正在检查当前 BOSS 页面…");

    resolveInspection?.();
    await flushAsyncHandlers();
    expect(button?.disabled).toBe(false);
    expect(button?.textContent).toBe("检查当前 BOSS 页面");
    dom.window.close();
  });

  it("shows an actionable read-only sync failure instead of a generic hint", async () => {
    const { bridge } = bridgeWithStatus({ paired: true });
    bridge.syncBossReadOnly = vi.fn(() =>
      Promise.reject(new Error("detail_api_access_missing")),
    );
    const dom = createControlDocument(bridge);
    dom.window.eval(compileControlRenderer());
    await flushAsyncHandlers();

    dom.window.document
      .querySelector<HTMLButtonElement>("#sync-boss-readonly")
      ?.click();
    await flushAsyncHandlers();

    expect(
      dom.window.document.querySelector("#diagnostic-result")?.textContent,
    ).toContain("缺少搜索页只读索引");
    dom.window.close();
  });
});
