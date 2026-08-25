import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

import electronSquirrelStartup from "electron-squirrel-startup";
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  session,
  shell,
  Tray,
} from "electron";

import { BackendClient } from "./backend-client";
import type { ConversationContext } from "./connectors/connector";
import { BossConnector } from "./connectors/boss/connector";
import {
  createBossReadOnlyDiagnosticScript,
  type BossReadOnlyDiagnostic,
} from "./connectors/boss/read-only-diagnostic";
import {
  isAllowedSameOriginRedirectAbort,
  loadUrlUntilReady,
  shouldLoadBossRuntimeOrigin,
} from "./connectors/boss/navigation";
import {
  createBossReadOnlyJobIndexProbeScript,
  splitBossReadOnlyJobIndexProbe,
  type BossReadOnlyJobAccess,
  type BossReadOnlyJobIndexProbe,
  type BossReadOnlyJobIndexSummary,
} from "./connectors/boss/read-only-job-index";
import { BossReadOnlyNetworkCapture } from "./connectors/boss/read-only-network-capture";
import {
  createBossReadOnlyValueProbeScript,
  type BossReadOnlyValueProbe,
} from "./connectors/boss/value-probe";
import { resolveConnectorOrigin } from "./connectors/boss/selectors";
import type { ActionCommand, ConnectorState } from "./contracts";
import { SafeCredentialStore } from "./credential-store";
import {
  assertConnectorAccess,
  assertReadOnlyAccess,
} from "./connector-access";
import { MessageSyncCursor } from "./message-sync";
import {
  ConnectorCommandExecutor,
  ConnectorPageScheduler,
} from "./connector-runtime";
import {
  assertCompanionResourcePaths,
  resolveCompanionResourcePaths,
} from "./resources";

if (electronSquirrelStartup) app.quit();

const BACKEND_ORIGIN =
  process.env.JOBPILOT_BACKEND_ORIGIN ?? "http://127.0.0.1:8080";
const BOSS_PARTITION = "persist:jobpilot-boss";
const LOCAL_BOSS_COMPATIBLE =
  process.env.JOBPILOT_BOSS_COMPATIBLE?.trim().toLowerCase() !== "false";
const ACCEPTANCE_MODE = process.env.JOBPILOT_ACCEPTANCE_MODE === "1";
const BOSS_AUTOMATION_WRITES_ENABLED =
  ACCEPTANCE_MODE || process.env.JOBPILOT_BOSS_WRITES_ENABLED === "1";
const LIVE_READONLY_ACCEPTANCE =
  process.env.JOBPILOT_LIVE_READONLY_ACCEPTANCE === "1";
const LIVE_READONLY_CONTACT_CONFIRMED =
  process.env.JOBPILOT_LIVE_READONLY_CONTACT_CONFIRMED === "1";
const LIVE_READONLY_PAIRING_CODE =
  process.env.JOBPILOT_LIVE_READONLY_PAIRING_CODE?.trim() ?? "";
const LIVE_SEND_SMOKE_ACTION_ID =
  process.env.JOBPILOT_LIVE_SEND_SMOKE_ACTION_ID?.trim() ?? "";
const LIVE_SEND_SMOKE_CONFIRMED =
  process.env.JOBPILOT_LIVE_SEND_SMOKE_CONFIRMED === "1";
const LIVE_SEND_SMOKE_PAIRING_CODE =
  process.env.JOBPILOT_LIVE_SEND_SMOKE_PAIRING_CODE?.trim() ?? "";
const LIVE_SEND_EVIDENCE_ACTION_ID =
  process.env.JOBPILOT_LIVE_SEND_EVIDENCE_ACTION_ID?.trim() ?? "";
const LIVE_SEND_INPUT_DIAGNOSTIC_ACTION_ID =
  process.env.JOBPILOT_LIVE_SEND_INPUT_DIAGNOSTIC_ACTION_ID?.trim() ?? "";
const LIVE_SEND_PREFLIGHT_TARGET_URL =
  process.env.JOBPILOT_LIVE_SEND_PREFLIGHT_TARGET_URL?.trim() ?? "";
const LIVE_SEND_PREFLIGHT_POSITION_ID =
  process.env.JOBPILOT_LIVE_SEND_PREFLIGHT_POSITION_ID?.trim() ?? "";
const LIVE_SEND_PREFLIGHT_POSITION_TITLE =
  process.env.JOBPILOT_LIVE_SEND_PREFLIGHT_POSITION_TITLE?.trim() ?? "";
const LIVE_SEND_PREFLIGHT_COMPANY_NAME =
  process.env.JOBPILOT_LIVE_SEND_PREFLIGHT_COMPANY_NAME?.trim() ?? "";
const LIVE_SEND_PREFLIGHT_EXPECTED_TEXT =
  process.env.JOBPILOT_LIVE_SEND_PREFLIGHT_EXPECTED_TEXT?.trim() ?? "";
const LIVE_RECOVERY_PREFLIGHT =
  process.env.JOBPILOT_LIVE_RECOVERY_PREFLIGHT === "1";
const LIVE_RECOVERY_POSITION_ID =
  process.env.JOBPILOT_LIVE_RECOVERY_POSITION_ID?.trim() ?? "";
const LIVE_RECOVERY_POSITION_TITLE =
  process.env.JOBPILOT_LIVE_RECOVERY_POSITION_TITLE?.trim() ?? "";
const LIVE_RECOVERY_COMPANY_NAME =
  process.env.JOBPILOT_LIVE_RECOVERY_COMPANY_NAME?.trim() ?? "";
const LIVE_RECOVERY_SYNC_TARGET_URL =
  process.env.JOBPILOT_LIVE_RECOVERY_SYNC_TARGET_URL?.trim() ?? "";
const LIVE_RECOVERY_SYNC_PAIRING_CODE =
  process.env.JOBPILOT_LIVE_RECOVERY_SYNC_PAIRING_CODE?.trim() ?? "";
const BOSS_RUNTIME_ORIGIN = resolveConnectorOrigin(
  ACCEPTANCE_MODE,
  process.env.JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN,
);
const BOSS_RUNTIME_ENTRY_URL = new URL("/web/geek/jobs", BOSS_RUNTIME_ORIGIN)
  .href;
const COMMAND_INTERVAL_MS = ACCEPTANCE_MODE ? 500 : 5000;
const HEARTBEAT_INTERVAL_MS = ACCEPTANCE_MODE ? 750 : 15_000;
const MESSAGE_SYNC_INTERVAL_MS = ACCEPTANCE_MODE ? 500 : 5000;
const NOTIFICATION_INTERVAL_MS = ACCEPTANCE_MODE ? 500 : 30_000;
let controlWindow: BrowserWindow | null = null;
let bossWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let connector: BossConnector | null = null;
let client: BackendClient | null = null;
let stopped = true;
let connectorState: ConnectorState = "disabled";
let backendState = "未连接";
let heartbeatBusy = false;
const readOnlyJobAccessById = new Map<string, BossReadOnlyJobAccess>();
let readOnlyNetworkCapture: BossReadOnlyNetworkCapture | null = null;
let notificationBusy = false;
let isQuitting = false;
let readOnlyMode = false;
let readOnlyPositionContext: ConversationContext | null = null;
const messageSyncCursor = new MessageSyncCursor();
const connectorPageScheduler = new ConnectorPageScheduler();
let commandExecutor: ConnectorCommandExecutor | null = null;

function getDeviceId(): string {
  const statePath = path.join(app.getPath("userData"), "device.json");
  try {
    const value = JSON.parse(readFileSync(statePath, "utf8")) as {
      deviceId?: unknown;
    };
    if (typeof value.deviceId === "string" && value.deviceId.length >= 8)
      return value.deviceId;
  } catch {
    // First run creates a local non-secret device identifier.
  }
  const deviceId = randomUUID();
  writeFileSync(statePath, JSON.stringify({ deviceId }), {
    encoding: "utf8",
    mode: 0o600,
  });
  return deviceId;
}

function createControlWindow(): BrowserWindow {
  const resources = assertCompanionResourcePaths(
    resolveCompanionResourcePaths(app.getAppPath()),
  );
  const window = new BrowserWindow({
    width: 660,
    height: 620,
    show: false,
    title: "JobPilot Companion",
    webPreferences: {
      preload: resources.preloadScript,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  window.webContents.on("preload-error", () => {
    console.error("companion_control_preload_failed");
  });
  window.webContents.on("render-process-gone", () => {
    console.error("companion_control_renderer_gone");
  });
  window.webContents.on(
    "did-fail-load",
    (_event, _errorCode, _errorDescription, _url, isMainFrame) => {
      if (isMainFrame) console.error("companion_control_page_load_failed");
    },
  );
  void window.loadFile(resources.controlHtml).catch(() => {
    console.error("companion_control_page_load_failed");
    window.destroy();
    app.exit(1);
  });
  window.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      window.hide();
    }
  });
  return window;
}

function createBossWindow(): BrowserWindow {
  const bossSession = session.fromPartition(BOSS_PARTITION, { cache: true });
  bossSession.setPermissionRequestHandler(
    (_webContents, _permission, callback) => {
      callback(false);
    },
  );
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    show: true,
    title: "JobPilot · BOSS 专用浏览器",
    webPreferences: {
      partition: BOSS_PARTITION,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.origin === BOSS_RUNTIME_ORIGIN)
        void window.loadURL(target.href);
    } catch {
      // Invalid and non-allowlisted targets are denied.
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin !== BOSS_RUNTIME_ORIGIN) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });
  window.on("closed", () => {
    stopped = true;
    connector?.stop();
    connectorState = "stopped";
    connector = null;
    commandExecutor = null;
    bossWindow = null;
    readOnlyMode = false;
    readOnlyPositionContext = null;
    readOnlyJobAccessById.clear();
    readOnlyNetworkCapture = null;
  });
  connector = new BossConnector(
    window.webContents,
    bossSession,
    () => {
      window.show();
      window.focus();
      window.webContents.focus();
    },
    BOSS_RUNTIME_ORIGIN,
  );
  connector.setCapturedJobCandidatesProvider(
    () => readOnlyNetworkCapture?.getLatestJobs() ?? [],
  );
  return window;
}

function ensureCommandExecutor(): void {
  if (!commandExecutor && connector && client) {
    commandExecutor = new ConnectorCommandExecutor(
      connector,
      client,
      messageSyncCursor,
      randomUUID,
    );
  }
}

async function loadBossRuntimeOrigin(window: BrowserWindow): Promise<void> {
  try {
    await loadUrlUntilReady(
      {
        loadURL: (url) => window.loadURL(url),
        stop: () => {
          window.webContents.stop();
        },
      },
      BOSS_RUNTIME_ENTRY_URL,
      async () => {
        if (window.isDestroyed()) return false;
        try {
          return (await window.webContents.executeJavaScript(
            `document.readyState !== 'loading' && Boolean(document.body) && new URL(location.href).origin === ${JSON.stringify(BOSS_RUNTIME_ORIGIN)}`,
          )) as boolean;
        } catch {
          return false;
        }
      },
      15_000,
    );
  } catch (error) {
    if (
      !isAllowedSameOriginRedirectAbort(
        error,
        window.webContents.getURL(),
        BOSS_RUNTIME_ORIGIN,
      )
    ) {
      throw error;
    }
  }
  await waitForBossRuntimeDocument(window);
}

async function waitForBossRuntimeDocument(
  window: BrowserWindow,
): Promise<void> {
  const documentReady = async (): Promise<boolean> => {
    try {
      return (await window.webContents.executeJavaScript(
        `document.readyState !== 'loading' && Boolean(document.body) && new URL(location.href).origin === ${JSON.stringify(BOSS_RUNTIME_ORIGIN)}`,
      )) as boolean;
    } catch {
      return false;
    }
  };
  if (await documentReady()) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timeout);
      window.webContents.off("did-finish-load", handleFinished);
      window.webContents.off("did-fail-load", handleFailed);
    };
    const handleFinished = (): void => {
      cleanup();
      resolve();
    };
    const handleFailed = (
      _event: Electron.Event,
      errorCode: number,
      errorDescription: string,
      _validatedUrl: string,
      isMainFrame: boolean,
    ): void => {
      if (!isMainFrame || errorCode === -3) return;
      cleanup();
      reject(new Error(`boss_runtime_load_failed:${errorDescription}`));
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("boss_runtime_load_timeout"));
    }, 15_000);
    window.webContents.on("did-finish-load", handleFinished);
    window.webContents.on("did-fail-load", handleFailed);
    void documentReady().then((ready) => {
      if (ready) handleFinished();
    });
  });
  const current = new URL(window.webContents.getURL());
  if (current.origin !== BOSS_RUNTIME_ORIGIN) {
    throw new Error("boss_runtime_origin_not_allowed");
  }
}

async function openBossReadOnly(): Promise<void> {
  if (!client) throw new Error("companion_not_ready");
  assertReadOnlyAccess(client.isPaired());
  stopped = true;
  connector?.stop();
  commandExecutor = null;
  connectorState = "disabled";
  readOnlyMode = true;
  readOnlyPositionContext = null;
  readOnlyJobAccessById.clear();
  if (!bossWindow) bossWindow = createBossWindow();
  const runtimeWindow = bossWindow;
  if (!readOnlyNetworkCapture) {
    readOnlyNetworkCapture = new BossReadOnlyNetworkCapture(
      runtimeWindow.webContents.debugger,
      BOSS_RUNTIME_ORIGIN,
    );
  }
  await readOnlyNetworkCapture.start();
  if (
    shouldLoadBossRuntimeOrigin(
      runtimeWindow.webContents.getURL(),
      BOSS_RUNTIME_ORIGIN,
    )
  )
    await loadBossRuntimeOrigin(runtimeWindow);
  if (runtimeWindow.isDestroyed() || bossWindow !== runtimeWindow)
    throw new Error("boss_runtime_window_closed");
  const current = new URL(runtimeWindow.webContents.getURL());
  if (current.origin !== BOSS_RUNTIME_ORIGIN) {
    throw new Error("boss_runtime_origin_not_allowed");
  }
  connector?.resumeReadOnly();
  runtimeWindow.show();
  runtimeWindow.focus();
}

interface ReadOnlySyncSummary {
  pageHint: "search" | "detail" | "conversation";
  recordsRead: number;
  recordsSynced: number;
  status: "indexed" | "synced";
}

interface LiveReadOnlyAcceptanceReport {
  schema_version: "boss-live-readonly-acceptance-v1";
  started_at: string;
  completed_at: string | null;
  status: "running" | "passed" | "failed";
  stage: "starting" | "search" | "detail" | "conversation" | "complete";
  search: { records_read: number } | null;
  detail: { records_read: number; records_synced: number } | null;
  conversation: { records_read: number; records_synced: number } | null;
  overlay_probe: {
    new_class_tokens: Array<{ token: string; count: number }>;
    editor_count: number;
    boss_window_count: number;
  } | null;
  error_code: string | null;
}

let liveReadOnlyAcceptanceReport: LiveReadOnlyAcceptanceReport | null = null;

function writeLiveReadOnlyAcceptanceReport(
  update: Partial<LiveReadOnlyAcceptanceReport>,
): void {
  if (!liveReadOnlyAcceptanceReport) {
    liveReadOnlyAcceptanceReport = {
      schema_version: "boss-live-readonly-acceptance-v1",
      started_at: new Date().toISOString(),
      completed_at: null,
      status: "running",
      stage: "starting",
      search: null,
      detail: null,
      conversation: null,
      overlay_probe: null,
      error_code: null,
    };
  }
  Object.assign(liveReadOnlyAcceptanceReport, update);
  writeFileSync(
    path.join(app.getPath("userData"), "boss-live-readonly-acceptance.json"),
    JSON.stringify(liveReadOnlyAcceptanceReport, null, 2),
    { encoding: "utf8", mode: 0o600 },
  );
}

interface LiveSendSmokeReport {
  schema_version: "boss-live-send-smoke-v1";
  started_at: string;
  completed_at: string | null;
  status: "running" | "passed" | "failed" | "unknown";
  action_id: string;
  action_status: "succeeded" | "failed" | "unknown" | null;
  result_code: string | null;
  messages_synced: number;
  error_code: string | null;
}

let liveSendSmokeReport: LiveSendSmokeReport | null = null;

function writeLiveSendSmokeReport(update: Partial<LiveSendSmokeReport>): void {
  if (!liveSendSmokeReport) {
    liveSendSmokeReport = {
      schema_version: "boss-live-send-smoke-v1",
      started_at: new Date().toISOString(),
      completed_at: null,
      status: "running",
      action_id: LIVE_SEND_SMOKE_ACTION_ID,
      action_status: null,
      result_code: null,
      messages_synced: 0,
      error_code: null,
    };
  }
  Object.assign(liveSendSmokeReport, update);
  writeFileSync(
    path.join(app.getPath("userData"), "boss-live-send-smoke.json"),
    JSON.stringify(liveSendSmokeReport, null, 2),
    { encoding: "utf8", mode: 0o600 },
  );
}

function validPositionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      value,
    )
  );
}

async function syncBossReadOnly(): Promise<ReadOnlySyncSummary> {
  if (!readOnlyMode || !stopped || !bossWindow || !connector || !client)
    throw new Error("readonly_window_not_open");
  const activeConnector = connector;
  const activeClient = client;
  activeConnector.resumeReadOnly();
  const scheduled = await connectorPageScheduler.tryRun(async () => {
    const capability = await activeConnector.detectCapability();
    if (capability.kind === "search") {
      const jobs = await activeConnector.scanVisibleResults(50);
      readOnlyPositionContext = null;
      return {
        pageHint: "search",
        recordsRead: jobs.length,
        recordsSynced: 0,
        status: "indexed",
      } satisfies ReadOnlySyncSummary;
    }
    if (capability.kind === "detail") {
      const detail = await activeConnector.readJobDetail();
      const result = await activeClient.event<{
        status: string;
        position_id?: unknown;
      }>(randomUUID(), "readonly_job_synced", { ...detail });
      if (!validPositionId(result.position_id))
        throw new Error("readonly_position_mapping_missing");
      if (!detail.title) throw new Error("readonly_position_title_missing");
      readOnlyPositionContext = {
        position_id: result.position_id,
        external_thread_id: detail.external_id,
        position_title: detail.title,
      };
      return {
        pageHint: "detail",
        recordsRead: 1,
        recordsSynced: 1,
        status: "synced",
      } satisfies ReadOnlySyncSummary;
    }
    if (capability.kind === "conversation") {
      if (!readOnlyPositionContext)
        throw new Error("readonly_detail_sync_required");
      const messages = await activeConnector.syncVisibleMessages(
        readOnlyPositionContext,
      );
      let recordsSynced = 0;
      for (const message of messages) {
        if (
          messageSyncCursor.has(
            message.external_thread_id,
            message.external_message_id,
          )
        )
          continue;
        await activeClient.event(randomUUID(), "readonly_message_synced", {
          ...message,
        });
        messageSyncCursor.add(
          message.external_thread_id,
          message.external_message_id,
        );
        recordsSynced += 1;
      }
      return {
        pageHint: "conversation",
        recordsRead: messages.length,
        recordsSynced,
        status: "synced",
      } satisfies ReadOnlySyncSummary;
    }
    throw new Error(`readonly_sync_unsupported:${capability.reason}`);
  });
  if (!scheduled.ran) throw new Error("readonly_sync_busy");
  return scheduled.value;
}

async function waitForLiveCapability(
  expected: "search" | "detail" | "conversation",
  timeoutMs = 30_000,
): Promise<void> {
  if (!connector || !bossWindow) throw new Error("live_runtime_missing");
  const deadline = Date.now() + timeoutMs;
  let lastReason = "capability_not_checked";
  while (Date.now() < deadline) {
    if (bossWindow.isDestroyed()) throw new Error("boss_runtime_window_closed");
    connector.resumeReadOnly();
    const capability = await connector.detectCapability();
    if (capability.kind === expected) return;
    if (["captcha", "risk_control", "login_required"].includes(capability.kind))
      throw new Error(`live_capability_blocked:${capability.reason}`);
    lastReason = capability.reason;
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`live_capability_timeout:${expected}:${lastReason}`);
}

async function firstVisibleDetailTarget(): Promise<string> {
  if (!bossWindow || bossWindow.isDestroyed())
    throw new Error("live_runtime_missing");
  return (await bossWindow.webContents.executeJavaScript(`(() => {
    const visible = ${String.raw`(element) => {
      for (let current = element; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (current.hidden || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      }
      return true;
    }`};
    const links = [...document.querySelectorAll('.job-card-wrap a[href*="/job_detail/"]')].filter(visible);
    const target = links[0]?.href || '';
    const parsed = target ? new URL(target, location.href) : null;
    if (!parsed || parsed.origin !== ${JSON.stringify(BOSS_RUNTIME_ORIGIN)} || !/^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(parsed.pathname)) throw new Error('live_detail_target_missing');
    return parsed.origin + parsed.pathname;
  })()`)) as string;
}

async function openVisibleConversationOverlay(): Promise<void> {
  if (!LIVE_READONLY_CONTACT_CONFIRMED)
    throw new Error("live_contact_confirmation_missing");
  if (!bossWindow || bossWindow.isDestroyed())
    throw new Error("live_runtime_missing");
  const runtimeWindow = bossWindow;
  const target = (await runtimeWindow.webContents.executeJavaScript(`(() => {
    const visible = (element) => {
      for (let current = element; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (current.hidden || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      }
      return true;
    };
    const direct = [...document.querySelectorAll('.op-btn-chat')].filter(visible);
    const labelled = [...document.querySelectorAll('button,a')].filter((element) => visible(element) && /立即沟通|继续沟通/u.test((element.textContent || '').trim()));
    const controls = [...new Set([...direct, ...labelled])];
    if (controls.length !== 1) throw new Error('live_contact_control_count:' + controls.length);
    const rect = controls[0].getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) throw new Error('live_contact_control_not_actionable');
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  })()`)) as { x: number; y: number; width: number; height: number };
  const x = Math.round(target.x + target.width / 2);
  const y = Math.round(target.y + target.height / 2);
  runtimeWindow.show();
  runtimeWindow.focus();
  runtimeWindow.webContents.sendInputEvent({ type: "mouseMove", x, y });
  runtimeWindow.webContents.sendInputEvent({
    type: "mouseDown",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
  runtimeWindow.webContents.sendInputEvent({
    type: "mouseUp",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
}

function blockUnsafeBossContactControl(operation: string): void {
  throw new Error(`boss_contact_auto_message_side_effect:${operation}`);
}

async function visibleStructureProbe(): Promise<{
  class_tokens: Array<{ token: string; count: number }>;
  editor_count: number;
}> {
  if (!bossWindow || bossWindow.isDestroyed())
    throw new Error("live_runtime_missing");
  return (await bossWindow.webContents.executeJavaScript(`(() => {
    const visible = (element) => {
      for (let current = element; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (current.hidden || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      }
      return true;
    };
    const counts = new Map();
    for (const element of [...document.querySelectorAll('[class]')].filter(visible)) {
      for (const token of element.classList) {
        if (/^[A-Za-z0-9_-]{1,80}$/u.test(token)) counts.set(token, (counts.get(token) || 0) + 1);
      }
    }
    return {
      class_tokens: [...counts.entries()].map(([token, count]) => ({ token, count })),
      editor_count: [...document.querySelectorAll('[contenteditable="true"],textarea')].filter(visible).length,
    };
  })()`)) as {
    class_tokens: Array<{ token: string; count: number }>;
    editor_count: number;
  };
}

async function runLiveReadOnlyAcceptance(): Promise<void> {
  if (!client) throw new Error("live_acceptance_client_missing");
  if (LIVE_READONLY_PAIRING_CODE) {
    if (!/^\d{6}$/u.test(LIVE_READONLY_PAIRING_CODE))
      throw new Error("live_pairing_code_invalid");
    await client.pair(LIVE_READONLY_PAIRING_CODE, "Windows 11 Companion");
  }
  if (!client.isPaired()) throw new Error("live_acceptance_not_paired");
  writeLiveReadOnlyAcceptanceReport({ stage: "starting" });
  await openBossReadOnly();
  await waitForLiveCapability("search");
  const search = await syncBossReadOnly();
  writeLiveReadOnlyAcceptanceReport({
    stage: "search",
    search: { records_read: search.recordsRead },
  });
  console.log(
    `LIVE_SEARCH_PASS=${JSON.stringify({ recordsRead: search.recordsRead, status: search.status })}`,
  );

  const detailTarget = await firstVisibleDetailTarget();
  if (!bossWindow || bossWindow.isDestroyed())
    throw new Error("live_runtime_missing");
  const runtimeWindow = bossWindow;
  await loadUrlUntilReady(
    {
      loadURL: (url) => runtimeWindow.loadURL(url),
      stop: () => {
        runtimeWindow.webContents.stop();
      },
    },
    detailTarget,
    async () => {
      if (runtimeWindow.isDestroyed()) return false;
      try {
        return (await runtimeWindow.webContents.executeJavaScript(
          `document.readyState !== 'loading' && Boolean(document.body) && /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(new URL(location.href).pathname)`,
        )) as boolean;
      } catch {
        return false;
      }
    },
    15_000,
  );
  await waitForBossRuntimeDocument(runtimeWindow);
  await waitForLiveCapability("detail");
  const detail = await syncBossReadOnly();
  writeLiveReadOnlyAcceptanceReport({
    stage: "detail",
    detail: {
      records_read: detail.recordsRead,
      records_synced: detail.recordsSynced,
    },
  });
  console.log(
    `LIVE_DETAIL_PASS=${JSON.stringify({ recordsRead: detail.recordsRead, recordsSynced: detail.recordsSynced })}`,
  );

  blockUnsafeBossContactControl("readonly_acceptance");
  const structureBefore = await visibleStructureProbe();
  await openVisibleConversationOverlay();
  await new Promise<void>((resolve) => setTimeout(resolve, 2_000));
  const structureAfter = await visibleStructureProbe();
  const beforeCounts = new Map(
    structureBefore.class_tokens.map((item) => [item.token, item.count]),
  );
  writeLiveReadOnlyAcceptanceReport({
    overlay_probe: {
      new_class_tokens: structureAfter.class_tokens
        .filter((item) => item.count > (beforeCounts.get(item.token) ?? 0))
        .map((item) => ({
          token: item.token,
          count: item.count - (beforeCounts.get(item.token) ?? 0),
        }))
        .sort(
          (left, right) =>
            right.count - left.count || left.token.localeCompare(right.token),
        )
        .slice(0, 80),
      editor_count: structureAfter.editor_count,
      boss_window_count: BrowserWindow.getAllWindows().filter((window) => {
        try {
          return (
            new URL(window.webContents.getURL()).origin === BOSS_RUNTIME_ORIGIN
          );
        } catch {
          return false;
        }
      }).length,
    },
  });
  await waitForLiveCapability("conversation");
  const conversation = await syncBossReadOnly();
  writeLiveReadOnlyAcceptanceReport({
    stage: "conversation",
    conversation: {
      records_read: conversation.recordsRead,
      records_synced: conversation.recordsSynced,
    },
  });
  console.log(
    `LIVE_CONVERSATION_PASS=${JSON.stringify({ recordsRead: conversation.recordsRead, recordsSynced: conversation.recordsSynced })}`,
  );
}

async function runLiveSendSmoke(): Promise<void> {
  if (!LIVE_SEND_SMOKE_CONFIRMED)
    throw new Error("live_send_explicit_confirmation_missing");
  if (!validPositionId(LIVE_SEND_SMOKE_ACTION_ID))
    throw new Error("live_send_action_id_invalid");
  if (!client) throw new Error("live_send_client_missing");
  if (LIVE_SEND_SMOKE_PAIRING_CODE) {
    if (!/^\d{6}$/u.test(LIVE_SEND_SMOKE_PAIRING_CODE))
      throw new Error("live_send_pairing_code_invalid");
    await client.pair(LIVE_SEND_SMOKE_PAIRING_CODE, "Windows 11 Companion");
  }
  if (!client.isPaired()) throw new Error("live_send_not_paired");
  writeLiveSendSmokeReport({ status: "running" });

  if (!bossWindow) bossWindow = createBossWindow();
  await loadBossRuntimeOrigin(bossWindow);
  if (!connector) throw new Error("live_send_connector_missing");
  const command = await client.claimExactSmoke(LIVE_SEND_SMOKE_ACTION_ID);
  if (
    !command ||
    command.id !== LIVE_SEND_SMOKE_ACTION_ID ||
    command.kind !== "send_outreach"
  ) {
    throw new Error("live_send_action_not_claimable");
  }

  const executionResult: {
    status?: "succeeded" | "failed" | "unknown";
    code?: string;
  } = {};
  let messagesSynced = 0;
  const smokePort = {
    event: async <T extends Record<string, unknown> = Record<string, unknown>>(
      eventId: string,
      eventType: string,
      payload: Record<string, unknown>,
    ): Promise<T> => {
      const result = await client?.event<T>(eventId, eventType, payload);
      if (!result) throw new Error("live_send_event_result_missing");
      if (eventType === "message_synced") messagesSynced += 1;
      return result;
    },
    result: async (
      actionId: string,
      status: "succeeded" | "failed" | "unknown",
      code: string,
    ): Promise<void> => {
      if (actionId !== LIVE_SEND_SMOKE_ACTION_ID)
        throw new Error("live_send_result_action_mismatch");
      executionResult.status = status;
      executionResult.code = code;
      await client?.result(actionId, status, code);
    },
  };
  const executor = new ConnectorCommandExecutor(
    connector,
    smokePort,
    new MessageSyncCursor(),
    randomUUID,
  );
  connector.resume();
  await executor.execute(command);
  const actionStatus = executionResult.status ?? null;
  const resultCode = executionResult.code ?? null;
  writeLiveSendSmokeReport({
    action_status: actionStatus,
    result_code: resultCode,
    messages_synced: messagesSynced,
  });
  if (actionStatus !== "succeeded")
    throw new Error(
      `live_send_${actionStatus ?? "missing"}:${resultCode ?? "missing"}`,
    );
}

async function runLiveSendEvidence(): Promise<void> {
  if (!validPositionId(LIVE_SEND_EVIDENCE_ACTION_ID))
    throw new Error("live_send_evidence_action_id_invalid");
  const response = await fetch(
    new URL("/api/automation/actions", BACKEND_ORIGIN),
  );
  if (!response.ok) throw new Error("live_send_evidence_backend_unavailable");
  const actions = (await response.json()) as ActionCommand[];
  const action = actions.find(
    (candidate) => candidate.id === LIVE_SEND_EVIDENCE_ACTION_ID,
  );
  const payload = action?.payload;
  const message = payload?.outreach?.message;
  if (
    !action ||
    action.status !== "unknown" ||
    action.kind !== "send_outreach" ||
    !action.position_id ||
    !payload ||
    payload.trigger_source !== "real_send_smoke" ||
    !message ||
    !payload.target_position_title ||
    !payload.target_company_name
  ) {
    throw new Error("live_send_evidence_action_invalid");
  }
  const target = new URL(payload.target_external_id);
  const externalThreadId = target.pathname.match(
    /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
  )?.[1];
  if (
    target.origin !== BOSS_RUNTIME_ORIGIN ||
    target.search ||
    target.hash ||
    !externalThreadId
  ) {
    throw new Error("live_send_evidence_target_invalid");
  }
  if (!bossWindow) bossWindow = createBossWindow();
  if (!connector) throw new Error("live_send_evidence_connector_missing");
  connector.resume();
  const context = await connector.openExistingConversation({
    position_id: action.position_id,
    external_thread_id: externalThreadId,
    position_title: payload.target_position_title,
    company_name: payload.target_company_name,
  });
  let evidence = {
    outboundCount: 0,
    exactMatchCount: 0,
    stableExactMatchCount: 0,
  };
  let samples = 0;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    evidence = await connector.inspectOutboundTextEvidence(context, message);
    samples += 1;
    if (evidence.exactMatchCount > 0) break;
    if (attempt + 1 < 20)
      await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const exactPlatformTimes = (await connector.syncVisibleMessages(context))
    .filter(
      (candidate) =>
        candidate.direction === "outbound" &&
        candidate.body.trim() === message.trim(),
    )
    .map((candidate) => candidate.platform_time)
    .sort();
  console.log(
    `LIVE_SEND_EVIDENCE=${JSON.stringify({ ...evidence, samples, exactPlatformTimes })}`,
  );
}

async function runLiveSendInputDiagnostic(): Promise<void> {
  if (!validPositionId(LIVE_SEND_INPUT_DIAGNOSTIC_ACTION_ID))
    throw new Error("live_send_input_diagnostic_action_id_invalid");
  const response = await fetch(
    new URL("/api/automation/actions", BACKEND_ORIGIN),
  );
  if (!response.ok)
    throw new Error("live_send_input_diagnostic_backend_unavailable");
  const actions = (await response.json()) as ActionCommand[];
  const action = actions.find(
    (candidate) => candidate.id === LIVE_SEND_INPUT_DIAGNOSTIC_ACTION_ID,
  );
  const payload = action?.payload;
  const message = payload?.outreach?.message;
  if (
    !action ||
    action.status !== "unknown" ||
    action.kind !== "send_outreach" ||
    !action.position_id ||
    !payload ||
    payload.trigger_source !== "real_send_smoke" ||
    !message ||
    !payload.target_position_title ||
    !payload.target_company_name
  ) {
    throw new Error("live_send_input_diagnostic_action_invalid");
  }
  const target = new URL(payload.target_external_id);
  const externalThreadId = target.pathname.match(
    /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
  )?.[1];
  if (
    target.origin !== BOSS_RUNTIME_ORIGIN ||
    target.search ||
    target.hash ||
    !externalThreadId
  ) {
    throw new Error("live_send_input_diagnostic_target_invalid");
  }
  if (!bossWindow) bossWindow = createBossWindow();
  if (!connector)
    throw new Error("live_send_input_diagnostic_connector_missing");
  connector.resume();
  const context = await connector.openExistingConversation({
    position_id: action.position_id,
    external_thread_id: externalThreadId,
    position_title: payload.target_position_title,
    company_name: payload.target_company_name,
  });
  const diagnostic = await connector.diagnoseTextInputEvents(context, message);
  console.log(
    `LIVE_SEND_INPUT_DIAGNOSTIC=${JSON.stringify({
      textMatches: diagnostic.textMatches,
      textLength: diagnostic.textLength,
      eventCounts: diagnostic.eventCounts,
      trustedEventCounts: diagnostic.trustedEventCounts,
      inputTypes: diagnostic.inputTypes,
      button: diagnostic.button,
      vueComponentCount: diagnostic.vueComponentCount,
      vueStateMatches: diagnostic.vueStateMatches,
      editor: diagnostic.vueComponents.find(
        (component) => component.component === "Editor",
      ),
      listeners: diagnostic.listeners.filter((listener) =>
        ["composer", "button"].includes(listener.scope),
      ),
    })}`,
  );
}

async function runLiveSendPreflight(): Promise<void> {
  if (!validPositionId(LIVE_SEND_PREFLIGHT_POSITION_ID))
    throw new Error("live_send_preflight_position_id_invalid");
  if (
    !LIVE_SEND_PREFLIGHT_POSITION_TITLE ||
    LIVE_SEND_PREFLIGHT_POSITION_TITLE.length > 300
  )
    throw new Error("live_send_preflight_position_title_invalid");
  if (
    !LIVE_SEND_PREFLIGHT_COMPANY_NAME ||
    LIVE_SEND_PREFLIGHT_COMPANY_NAME.length > 300
  )
    throw new Error("live_send_preflight_company_name_invalid");
  const target = new URL(LIVE_SEND_PREFLIGHT_TARGET_URL);
  const externalThreadId = target.pathname.match(
    /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
  )?.[1];
  if (
    target.origin !== BOSS_RUNTIME_ORIGIN ||
    target.search ||
    target.hash ||
    !externalThreadId
  )
    throw new Error("live_send_preflight_target_invalid");
  if (!bossWindow) bossWindow = createBossWindow();
  await loadBossRuntimeOrigin(bossWindow);
  if (!connector) throw new Error("live_send_preflight_connector_missing");
  connector.resume();
  const expected: ConversationContext = {
    position_id: LIVE_SEND_PREFLIGHT_POSITION_ID,
    external_thread_id: externalThreadId,
    position_title: LIVE_SEND_PREFLIGHT_POSITION_TITLE,
    company_name: LIVE_SEND_PREFLIGHT_COMPANY_NAME,
  };
  const context = await connector.openConversation(target.href, expected);
  const messages = await connector.syncVisibleMessages(context);
  const sendTarget = await connector.inspectTextSendTarget(context);
  const outboundEvidence = LIVE_SEND_PREFLIGHT_EXPECTED_TEXT
    ? await connector.inspectOutboundTextEvidence(
        context,
        LIVE_SEND_PREFLIGHT_EXPECTED_TEXT,
      )
    : null;
  if (!sendTarget.ready) {
    console.log(
      `LIVE_SEND_PREFLIGHT_DIAGNOSTIC=${JSON.stringify({ composerCount: sendTarget.composerCount, buttonCount: sendTarget.buttonCount, editorCandidates: sendTarget.editorCandidates })}`,
    );
    throw new Error("target_count_invalid");
  }
  const inputDiagnostic = LIVE_SEND_PREFLIGHT_EXPECTED_TEXT
    ? await connector.diagnoseTextInputEvents(
        context,
        LIVE_SEND_PREFLIGHT_EXPECTED_TEXT,
      )
    : null;
  if (inputDiagnostic) {
    console.log(
      `LIVE_SEND_PREFLIGHT_INPUT=${JSON.stringify({
        textMatches: inputDiagnostic.textMatches,
        textLength: inputDiagnostic.textLength,
        eventCounts: inputDiagnostic.eventCounts,
        trustedEventCounts: inputDiagnostic.trustedEventCounts,
        button: inputDiagnostic.button,
        vueComponentCount: inputDiagnostic.vueComponentCount,
        vueStateMatches: inputDiagnostic.vueStateMatches,
        vueStateCandidates: inputDiagnostic.vueStateCandidates,
        vueComponents: inputDiagnostic.vueComponents,
        listeners: inputDiagnostic.listeners.filter((listener) =>
          ["composer", "button"].includes(listener.scope),
        ),
      })}`,
    );
  }
  console.log(
    `LIVE_SEND_PREFLIGHT_READY=${JSON.stringify({ messagesRead: messages.length, sendTargetReady: true, buttonInitiallyDisabled: sendTarget.buttonInitiallyDisabled, enterSubmits: sendTarget.enterSubmits, outboundEvidence })}`,
  );
}

async function runLiveRecoveryPreflight(): Promise<void> {
  if (
    !validPositionId(LIVE_RECOVERY_POSITION_ID) ||
    !LIVE_RECOVERY_POSITION_TITLE ||
    LIVE_RECOVERY_POSITION_TITLE.length > 300 ||
    !LIVE_RECOVERY_COMPANY_NAME ||
    LIVE_RECOVERY_COMPANY_NAME.length > 300
  ) {
    throw new Error("live_recovery_identity_invalid");
  }
  if (!bossWindow) bossWindow = createBossWindow();
  if (!connector) throw new Error("live_recovery_connector_missing");
  const expected: ConversationContext = {
    position_id: LIVE_RECOVERY_POSITION_ID,
    external_thread_id: "recovery-probe-thread",
    position_title: LIVE_RECOVERY_POSITION_TITLE,
    company_name: LIVE_RECOVERY_COMPANY_NAME,
  };
  connector.resume();
  let context: ConversationContext;
  try {
    context = await connector.openExistingConversation(expected);
  } catch (error) {
    try {
      const diagnostic =
        await connector.inspectExistingConversationList(expected);
      console.log(
        `LIVE_RECOVERY_LIST_DIAGNOSTIC=${JSON.stringify(diagnostic)}`,
      );
    } catch {
      console.log("LIVE_RECOVERY_LIST_DIAGNOSTIC=unavailable");
    }
    throw error;
  }
  const sendTarget = await connector.inspectTextSendTarget(context);
  if (!sendTarget.ready) throw new Error("live_recovery_send_target_invalid");
  console.log(
    `LIVE_RECOVERY_PREFLIGHT_READY=${JSON.stringify({ sendTargetReady: true, buttonInitiallyDisabled: sendTarget.buttonInitiallyDisabled, enterSubmits: sendTarget.enterSubmits })}`,
  );
}

async function runLiveRecoverySync(): Promise<void> {
  if (
    !LIVE_RECOVERY_POSITION_TITLE ||
    LIVE_RECOVERY_POSITION_TITLE.length > 300 ||
    !LIVE_RECOVERY_COMPANY_NAME ||
    LIVE_RECOVERY_COMPANY_NAME.length > 300
  ) {
    throw new Error("live_recovery_sync_identity_invalid");
  }
  const target = new URL(LIVE_RECOVERY_SYNC_TARGET_URL);
  if (
    target.origin !== BOSS_RUNTIME_ORIGIN ||
    target.search ||
    target.hash ||
    !/^\/job_detail\/[0-9A-Za-z_~-]{6,}\.html$/u.test(target.pathname)
  ) {
    throw new Error("live_recovery_sync_target_invalid");
  }
  if (!client) throw new Error("live_recovery_sync_client_missing");
  if (LIVE_RECOVERY_SYNC_PAIRING_CODE) {
    if (!/^\d{6}$/u.test(LIVE_RECOVERY_SYNC_PAIRING_CODE))
      throw new Error("live_recovery_sync_pairing_code_invalid");
    await client.pair(LIVE_RECOVERY_SYNC_PAIRING_CODE, "Windows 11 Companion");
  }
  if (!client.isPaired()) throw new Error("live_recovery_sync_not_paired");
  if (!bossWindow) bossWindow = createBossWindow();
  if (!connector) throw new Error("live_recovery_sync_connector_missing");
  connector.resume();
  await connector.openJobDetail(target.href);
  const detail = await connector.readJobDetail();
  if (
    detail.title?.trim() !== LIVE_RECOVERY_POSITION_TITLE ||
    detail.company?.trim() !== LIVE_RECOVERY_COMPANY_NAME
  ) {
    throw new Error("live_recovery_sync_identity_mismatch");
  }
  const result = await client.event<{
    status: string;
    position_id: string;
  }>(randomUUID(), "readonly_job_synced", { ...detail });
  if (!validPositionId(result.position_id))
    throw new Error("live_recovery_sync_position_invalid");
  console.log(
    `LIVE_RECOVERY_SYNC_READY=${JSON.stringify({ status: result.status, positionId: result.position_id })}`,
  );
}

async function inspectBossReadOnly(): Promise<{
  pageHint: BossReadOnlyDiagnostic["page_hint"];
  pathPattern: string;
  reportPath: string;
  adapterReady: boolean;
  adapterReason: string;
  valueReady: boolean;
  valueReason: string;
  capturedAt: string;
}> {
  if (!readOnlyMode || !stopped || !bossWindow)
    throw new Error("readonly_window_not_open");
  const report = (await bossWindow.webContents.executeJavaScript(
    createBossReadOnlyDiagnosticScript(BOSS_RUNTIME_ORIGIN),
  )) as BossReadOnlyDiagnostic;
  let jobIndexSummary: BossReadOnlyJobIndexSummary | null = null;
  const networkTelemetry =
    report.page_hint === "search"
      ? (readOnlyNetworkCapture?.getTelemetry() ?? null)
      : null;
  if (report.page_hint === "search") {
    const jobIndexProbe = (await bossWindow.webContents.executeJavaScript(
      createBossReadOnlyJobIndexProbeScript(
        BOSS_RUNTIME_ORIGIN,
        readOnlyNetworkCapture?.getLatestJobs() ?? [],
      ),
    )) as BossReadOnlyJobIndexProbe;
    const splitProbe = splitBossReadOnlyJobIndexProbe(jobIndexProbe);
    jobIndexSummary = splitProbe.summary;
    readOnlyJobAccessById.clear();
    if (jobIndexSummary.ready) {
      for (const record of splitProbe.records) {
        readOnlyJobAccessById.set(record.job_id, record);
      }
    }
  }
  let detailAccess: BossReadOnlyJobAccess | null = null;
  if (report.page_hint === "detail") {
    try {
      const current = new URL(bossWindow.webContents.getURL());
      const jobId = current.pathname.match(
        /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
      )?.[1];
      detailAccess = jobId ? (readOnlyJobAccessById.get(jobId) ?? null) : null;
    } catch {
      detailAccess = null;
    }
  }
  const valueProbe = (await bossWindow.webContents.executeJavaScript(
    createBossReadOnlyValueProbeScript(BOSS_RUNTIME_ORIGIN, detailAccess),
  )) as BossReadOnlyValueProbe;
  if (valueProbe.search && jobIndexSummary) {
    Object.assign(valueProbe.search, {
      api_resource_candidate_count: jobIndexSummary.resource_candidate_count,
      api_allowed_resource_count: jobIndexSummary.allowed_resource_count,
      api_request_count: jobIndexSummary.request_count,
      api_http_ok_count: jobIndexSummary.http_ok_count,
      api_schema_valid_count: jobIndexSummary.schema_valid_count,
      api_record_count: jobIndexSummary.api_record_count,
      api_captured_record_count: jobIndexSummary.captured_record_count,
      api_job_id_match_count: jobIndexSummary.job_id_match_count,
      api_title_match_count: jobIndexSummary.title_match_count,
      api_company_match_count: jobIndexSummary.company_match_count,
      api_identity_match_count: jobIndexSummary.identity_match_count,
      api_query_parameter_names: jobIndexSummary.query_parameter_names,
      api_unknown_query_parameter_names:
        jobIndexSummary.unknown_query_parameter_names,
      api_network_allowed_request_count:
        networkTelemetry?.allowed_request_count ?? 0,
      api_network_accepted_response_count:
        networkTelemetry?.accepted_response_count ?? 0,
      api_network_body_read_count: networkTelemetry?.body_read_count ?? 0,
      api_network_parsed_response_count:
        networkTelemetry?.parsed_response_count ?? 0,
      api_network_reason:
        networkTelemetry?.reason ?? "network_capture_not_available",
      api_reason: jobIndexSummary.reason,
    });
  }
  const reportPath = path.join(
    app.getPath("userData"),
    "boss-readonly-diagnostic.json",
  );
  const capturedAt = new Date().toISOString();
  writeFileSync(
    reportPath,
    JSON.stringify(
      {
        ...report,
        value_probe: valueProbe,
        captured_at: capturedAt,
      },
      null,
      2,
    ),
    { encoding: "utf8", mode: 0o600 },
  );
  return {
    pageHint: report.page_hint,
    pathPattern: report.path_pattern,
    reportPath,
    adapterReady: report.adapter_probe.ready,
    adapterReason: report.adapter_probe.reason,
    valueReady: valueProbe.ready,
    valueReason: valueProbe.reason,
    capturedAt,
  };
}

async function openBoss(): Promise<void> {
  if (!BOSS_AUTOMATION_WRITES_ENABLED)
    throw new Error("connector_writes_not_enabled");
  if (!client) throw new Error("companion_not_ready");
  if (!client.isPaired()) throw new Error("companion_not_paired");
  const access = await client.readiness();
  assertConnectorAccess(client.isPaired(), LOCAL_BOSS_COMPATIBLE, access);
  await readOnlyNetworkCapture?.stop();
  readOnlyNetworkCapture = null;
  if (!bossWindow) bossWindow = createBossWindow();
  if (
    shouldLoadBossRuntimeOrigin(
      bossWindow.webContents.getURL(),
      BOSS_RUNTIME_ORIGIN,
    )
  )
    await loadBossRuntimeOrigin(bossWindow);
  connector?.resume();
  await connector?.openSearch({
    keywords: [],
    city: null,
    salary_min: null,
    salary_max: null,
    experience: null,
    education: null,
    excluded_companies: [],
  });
  ensureCommandExecutor();
  stopped = false;
  readOnlyMode = false;
  readOnlyPositionContext = null;
  connectorState = "ready";
  bossWindow.show();
  bossWindow.focus();
}

async function emergencyStop(): Promise<void> {
  stopped = true;
  connector?.stop();
  connectorState = "stopped";
  try {
    await fetch(`${BACKEND_ORIGIN}/api/automation/emergency-stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stopped: true }),
    });
  } catch {
    backendState = "后端不可用；本地停止仍然有效";
  }
}

async function commandTick(): Promise<void> {
  if (stopped || !client || !connector || !commandExecutor) return;
  await connectorPageScheduler.tryRun(async () => {
    try {
      const command = await client?.claim();
      backendState = "已连接";
      if (!command) return;
      const outcome = await commandExecutor?.execute(command);
      if (outcome?.shouldPause) {
        stopped = true;
        connector?.stop();
        connectorState = "paused";
      }
    } catch {
      backendState = "后端或认证不可用";
      stopped = true;
      connector?.stop();
    }
  });
}

async function heartbeatTick(): Promise<void> {
  if (heartbeatBusy || !client) return;
  heartbeatBusy = true;
  try {
    const activeConnector = connector;
    if (!LOCAL_BOSS_COMPATIBLE) {
      stopped = true;
      activeConnector?.stop();
      connectorState = "incompatible";
      await client.heartbeat(connectorState, "local_compatibility_override");
      backendState = "已连接";
      return;
    }
    const scheduledCapability =
      activeConnector && !stopped
        ? await connectorPageScheduler.tryRun(() =>
            activeConnector.detectCapability(),
          )
        : null;
    if (scheduledCapability && !scheduledCapability.ran) return;
    const capability = scheduledCapability?.ran
      ? scheduledCapability.value
      : null;
    if (capability) {
      if (capability.kind === "captcha") connectorState = "challenge";
      else if (
        capability.kind === "risk_control" ||
        capability.kind === "unknown"
      )
        connectorState = "incompatible";
      else if (capability.kind === "login_required")
        connectorState = "login_required";
      else connectorState = "ready";
      if (connectorState !== "ready") {
        stopped = true;
        activeConnector?.stop();
      }
    }
    await client.heartbeat(connectorState, capability?.reason);
    backendState = "已连接";
  } catch {
    backendState = "后端或认证不可用";
    if (connector) connector.stop();
    stopped = true;
  } finally {
    heartbeatBusy = false;
  }
}

async function messageSyncTick(): Promise<void> {
  if (stopped || !client || !connector || !commandExecutor) return;
  await connectorPageScheduler.tryRun(async () => {
    try {
      await commandExecutor?.syncVisible();
    } catch {
      stopped = true;
      connector?.stop();
      connectorState = "incompatible";
      await client
        ?.event(randomUUID(), "connector_paused", {
          state: "incompatible",
          reason_code: "message_sync_fail_closed",
        })
        .catch(() => undefined);
    }
  });
}

async function notificationTick(): Promise<void> {
  if (notificationBusy || !client) return;
  notificationBusy = true;
  try {
    const items = await client.notifications();
    for (const item of items) {
      if (Notification.isSupported()) {
        new Notification({
          title: "JobPilot",
          body: item.safe_summary,
          silent: false,
        }).show();
      }
      await client.notificationDisplayed(item.id);
    }
  } catch {
    // Notifications are retried on the next bounded poll; no sensitive body is logged.
  } finally {
    notificationBusy = false;
  }
}

function registerIpc(): void {
  ipcMain.handle("control:status", () => ({
    paired: client?.isPaired() ?? false,
    stopped,
    connectorState,
    backendState,
    readOnlyMode,
  }));
  ipcMain.handle("control:pair", async (_event, code: unknown) => {
    if (typeof code !== "string" || !/^\d{6}$/.test(code))
      throw new Error("pairing_code_invalid");
    if (!client) throw new Error("backend_client_missing");
    await client.pair(code, "Windows 11 Companion");
    backendState = "已连接";
  });
  ipcMain.handle("control:open-boss-readonly", openBossReadOnly);
  ipcMain.handle("control:inspect-boss-readonly", inspectBossReadOnly);
  ipcMain.handle("control:sync-boss-readonly", syncBossReadOnly);
  ipcMain.handle("control:open-boss", openBoss);
  ipcMain.handle("control:take-over", () => {
    stopped = true;
    connector?.takeOver();
    connectorState = "paused";
  });
  ipcMain.handle("control:clear-session", async () => {
    stopped = true;
    await connector?.clearSession();
    messageSyncCursor.clear();
    commandExecutor = null;
    bossWindow?.close();
    await client?.event(randomUUID(), "session_cleared", {});
    connectorState = "disabled";
    readOnlyMode = false;
    readOnlyPositionContext = null;
  });
  ipcMain.handle("control:emergency-stop", emergencyStop);
  ipcMain.handle("control:open-web", () => shell.openExternal(BACKEND_ORIGIN));
  ipcMain.handle("control:set-autostart", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean")
      throw new Error("autostart_value_invalid");
    app.setLoginItemSettings({ openAtLogin: enabled });
  });
}

function createTray(): Tray {
  const pixel = nativeImage.createFromBuffer(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIElEQVR4nGNkYPj/n4ECwESJ5lEDRg0YNYDRAGrAAQBdVgIfR9TQWQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const result = new Tray(pixel);
  result.setToolTip("JobPilot Companion");
  result.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开 Companion", click: () => controlWindow?.show() },
      {
        label: "打开 JobPilot Web",
        click: () => void shell.openExternal(BACKEND_ORIGIN),
      },
      { label: "紧急停止", click: () => void emergencyStop() },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  result.on("double-click", () => controlWindow?.show());
  return result;
}

void app
  .whenReady()
  .then(() => {
    const credentialPath = path.join(
      app.getPath("userData"),
      "companion-refresh.bin",
    );
    client = new BackendClient(
      BACKEND_ORIGIN,
      getDeviceId(),
      new SafeCredentialStore(credentialPath),
    );
    registerIpc();
    controlWindow = createControlWindow();
    tray = createTray();
    setInterval(() => void commandTick(), COMMAND_INTERVAL_MS);
    setInterval(() => void heartbeatTick(), HEARTBEAT_INTERVAL_MS);
    setInterval(() => void messageSyncTick(), MESSAGE_SYNC_INTERVAL_MS);
    setInterval(() => void notificationTick(), NOTIFICATION_INTERVAL_MS);
    controlWindow.show();
    const liveModeCount = [
      LIVE_READONLY_ACCEPTANCE,
      Boolean(LIVE_SEND_SMOKE_ACTION_ID),
      Boolean(LIVE_SEND_EVIDENCE_ACTION_ID),
      Boolean(LIVE_SEND_INPUT_DIAGNOSTIC_ACTION_ID),
      Boolean(LIVE_SEND_PREFLIGHT_TARGET_URL),
      LIVE_RECOVERY_PREFLIGHT,
      Boolean(LIVE_RECOVERY_SYNC_TARGET_URL),
    ].filter(Boolean).length;
    if (liveModeCount > 1) throw new Error("live_acceptance_modes_conflict");
    if (LIVE_SEND_INPUT_DIAGNOSTIC_ACTION_ID) {
      void runLiveSendInputDiagnostic().then(
        () => {
          console.log("LIVE_SEND_INPUT_DIAGNOSTIC=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_send_input_diagnostic_error";
          console.error(`LIVE_SEND_INPUT_DIAGNOSTIC=FAIL:${safe}`);
          isQuitting = true;
          app.exit(1);
        },
      );
    } else if (LIVE_SEND_EVIDENCE_ACTION_ID) {
      void runLiveSendEvidence().then(
        () => {
          console.log("LIVE_SEND_EVIDENCE=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_send_evidence_error";
          console.error(`LIVE_SEND_EVIDENCE=FAIL:${safe}`);
          isQuitting = true;
          app.exit(1);
        },
      );
    } else if (LIVE_RECOVERY_SYNC_TARGET_URL) {
      void runLiveRecoverySync().then(
        () => {
          console.log("LIVE_RECOVERY_SYNC=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_recovery_sync_error";
          console.error(`LIVE_RECOVERY_SYNC=FAIL:${safe}`);
          isQuitting = true;
          app.exit(1);
        },
      );
    } else if (LIVE_RECOVERY_PREFLIGHT) {
      void runLiveRecoveryPreflight().then(
        () => {
          console.log("LIVE_RECOVERY_PREFLIGHT=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_recovery_preflight_error";
          console.error(`LIVE_RECOVERY_PREFLIGHT=FAIL:${safe}`);
          isQuitting = true;
          app.exit(1);
        },
      );
    } else if (LIVE_SEND_PREFLIGHT_TARGET_URL) {
      void runLiveSendPreflight().then(
        () => {
          console.log("LIVE_SEND_PREFLIGHT=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_send_preflight_error";
          console.error(`LIVE_SEND_PREFLIGHT=FAIL:${safe}`);
          isQuitting = true;
          app.exit(1);
        },
      );
    } else if (LIVE_SEND_SMOKE_ACTION_ID) {
      void runLiveSendSmoke().then(
        () => {
          writeLiveSendSmokeReport({
            completed_at: new Date().toISOString(),
            status: "passed",
          });
          console.log("LIVE_SEND_SMOKE=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_send_error";
          const status = raw.startsWith("live_send_unknown:")
            ? "unknown"
            : "failed";
          writeLiveSendSmokeReport({
            completed_at: new Date().toISOString(),
            status,
            error_code: safe,
          });
          console.error(`LIVE_SEND_SMOKE=${status.toUpperCase()}:${safe}`);
          if (status === "unknown") {
            stopped = true;
            connectorState = "stopped";
            connector?.takeOver();
            return;
          }
          isQuitting = true;
          app.exit(1);
        },
      );
    } else if (LIVE_READONLY_ACCEPTANCE) {
      void runLiveReadOnlyAcceptance().then(
        () => {
          writeLiveReadOnlyAcceptanceReport({
            completed_at: new Date().toISOString(),
            status: "passed",
            stage: "complete",
          });
          console.log("LIVE_READONLY_ACCEPTANCE=PASS");
          isQuitting = true;
          app.quit();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "unknown_error";
          const safe = /^[a-z0-9_.:-]{1,240}$/u.test(raw)
            ? raw
            : "unexpected_live_acceptance_error";
          writeLiveReadOnlyAcceptanceReport({
            completed_at: new Date().toISOString(),
            status: "failed",
            error_code: safe,
          });
          console.error(`LIVE_READONLY_ACCEPTANCE=FAIL:${safe}`);
          isQuitting = true;
          app.exit(1);
        },
      );
    }
  })
  .catch(() => {
    console.error("companion_startup_failed");
    app.exit(1);
  });

app.on("window-all-closed", () => {
  // Companion stays in the Windows tray until the user explicitly exits.
});

app.on("before-quit", () => {
  isQuitting = true;
  stopped = true;
  connector?.stop();
  tray?.destroy();
  tray = null;
});
