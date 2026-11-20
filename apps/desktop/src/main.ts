import { DiagnosticVisibleCards } from "./connectors/boss/detail-identity";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import os from "node:os";

import electronSquirrelStartup from "electron-squirrel-startup";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  session,
  Tray,
} from "electron";
import type { IpcMainInvokeEvent } from "electron";

import { BackendClient } from "./backend-client";
import { HeadlessSearchWorker } from "./headless-search";
import { StandaloneRuntimeManager } from "./standalone-runtime";
import { DesktopRuntimeManager, SpawnProcessRunner } from "./desktop-runtime";
import {
  DesktopWindowStatePresenter,
  isTrustedFrontendDocumentUrl,
} from "./desktop-navigation";
import { DesktopStateController } from "./desktop-state";
import type { ConversationContext } from "./connectors/connector";
import {
  BossConnector,
  clearBossSessionData,
} from "./connectors/boss/connector";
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
  assertRuntimeConfig,
  createPackagedRuntimeConfig,
  importRuntimeConfig,
  legacyRuntimeConfigCandidates,
} from "./runtime-config";
import {
  loadRuntimeManifest,
  resolveRuntimeDirectory,
} from "./runtime-manifest";
import {
  assertConnectorAccess,
  assertReadOnlyAccess,
} from "./connector-access";
import { MessageSyncCursor } from "./message-sync";
import { isTrustedDesktopSender } from "./ipc-access";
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
const DESKTOP_TEST_MODE = process.env.JOBPILOT_DESKTOP_TEST_MODE === "1";
const DEVELOPER_MODE = process.argv.includes("--developer-mode");
if (DESKTOP_TEST_MODE) {
  const testUserData = process.env.JOBPILOT_DESKTOP_TEST_USER_DATA ?? "";
  const resolvedTestData = realpathSync(testUserData);
  const temporaryRoot = realpathSync(os.tmpdir()) + path.sep;
  if (
    !path.isAbsolute(testUserData) ||
    !resolvedTestData.startsWith(temporaryRoot) ||
    !/^jobpilot-spec00[36]-/u.test(path.basename(resolvedTestData))
  ) {
    throw new Error("desktop_test_user_data_invalid");
  }
  app.setPath("userData", resolvedTestData);
}
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

const BOSS_AUTOMATION_WRITES_ENABLED =
  ACCEPTANCE_MODE || process.env.JOBPILOT_BOSS_WRITES_ENABLED !== "0";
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
  ACCEPTANCE_MODE || DESKTOP_TEST_MODE,
  process.env.JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN,
);
const BOSS_RUNTIME_ENTRY_URL = new URL("/web/geek/jobs", BOSS_RUNTIME_ORIGIN)
  .href;
const COMMAND_INTERVAL_MS = ACCEPTANCE_MODE || DESKTOP_TEST_MODE ? 500 : 5000;
const HEARTBEAT_INTERVAL_MS =
  ACCEPTANCE_MODE || DESKTOP_TEST_MODE ? 750 : 15_000;
const MESSAGE_SYNC_INTERVAL_MS =
  ACCEPTANCE_MODE || DESKTOP_TEST_MODE ? 500 : 5000;
const NOTIFICATION_INTERVAL_MS =
  ACCEPTANCE_MODE || DESKTOP_TEST_MODE ? 500 : 30_000;
let controlWindow: BrowserWindow | null = null;
let bossWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let trayMenu: Menu | null = null;
let trayActions = new Map<string, () => void>();
let connector: BossConnector | null = null;
let client: BackendClient | null = null;
let stopped = true;
let pollingGeneration = 0;
let connectorState: ConnectorState = "disabled";
let backendState = "未连接";
let heartbeatBusy = false;
const diagnosticVisibleCards = new DiagnosticVisibleCards();
let diagnosticNavigationEpoch = 0;
const readOnlyJobAccessById = new Map<string, BossReadOnlyJobAccess>();
let readOnlyNetworkCapture: BossReadOnlyNetworkCapture | null = null;
let listCaptureEnabled = false;
let captureGeneration = 0;
let notificationBusy = false;
let isQuitting = false;
let readOnlyMode = false;
let readOnlyPositionContext: ConversationContext | null = null;
const messageSyncCursor = new MessageSyncCursor();
const connectorPageScheduler = new ConnectorPageScheduler();
let commandExecutor: ConnectorCommandExecutor | null = null;
const desktopState = new DesktopStateController(DEVELOPER_MODE);
let runtimeManager: DesktopRuntimeManager | StandaloneRuntimeManager | null =
  null;
let configuredRuntime: ReturnType<typeof loadRuntimeManifest> | null = null;
let runtimeEnvironmentPath = "";
let runtimeInitialization: Promise<void> | null = null;
let frontendOrigin = BACKEND_ORIGIN;
let bootstrapUrl = "";
let legacyControlUrl = "";
let safeQuitStarted = false;
let legacyRuntimeDetected = false;
const headlessSearchWorker = new HeadlessSearchWorker({
  origin: BOSS_RUNTIME_ORIGIN,
  readCookies: () =>
    session.fromPartition(BOSS_PARTITION, { cache: true }).cookies.get({}),
  minimumTaskIntervalMs: 45_000,
  saveCookies: async (cookies, assertCurrent) => {
    const jar = session.fromPartition(BOSS_PARTITION, { cache: true }).cookies;
    for (const cookie of cookies) {
      assertCurrent();
      const host = cookie.domain?.replace(/^\./u, "");
      const expected = new URL(BOSS_RUNTIME_ORIGIN);
      if (
        !host ||
        ![
          expected.hostname,
          ...(expected.hostname === "www.zhipin.com" ? ["zhipin.com"] : []),
        ].includes(host)
      )
        throw new Error("headless_cookie_scope_invalid");
      await jar.set({
        url: `${expected.protocol}//${host}${cookie.path || "/"}`,
        name: cookie.name,
        value: cookie.value,
        path: cookie.path || "/",
        ...(cookie.domain?.startsWith(".") ? { domain: cookie.domain } : {}),
        ...(cookie.secure === undefined ? {} : { secure: cookie.secure }),
        ...(cookie.httpOnly === undefined ? {} : { httpOnly: cookie.httpOnly }),
        ...(cookie.sameSite === undefined ? {} : { sameSite: cookie.sameSite }),
        ...(cookie.expirationDate === undefined
          ? {}
          : { expirationDate: cookie.expirationDate }),
      });
      assertCurrent();
    }
  },
  onState: (state) => {
    connectorState = state;
    desktopState.update({ connectorState: state });
  },
});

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

function showBackgroundNoticeOnce(): void {
  const preferencePath = path.join(
    app.getPath("userData"),
    "desktop-preferences.json",
  );
  try {
    const value = JSON.parse(readFileSync(preferencePath, "utf8")) as {
      trayNoticeShown?: unknown;
    };
    if (value.trayNoticeShown === true) return;
  } catch {
    // Missing or invalid non-sensitive UI preferences are safely recreated.
  }
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: "JobPilot 正在后台运行",
        body: "可从系统托盘重新打开；退出 JobPilot 才会停止业务核心。",
      }).show();
    }
    writeFileSync(preferencePath, JSON.stringify({ trayNoticeShown: true }), {
      encoding: "utf8",
      mode: 0o600,
    });
  } catch {
    // A notification preference failure must not block hiding to the tray.
  }
}

function createControlWindow(): BrowserWindow {
  const resources = assertCompanionResourcePaths(
    resolveCompanionResourcePaths(app.getAppPath()),
  );
  const window = new BrowserWindow({
    width: ACCEPTANCE_MODE ? 660 : 1440,
    height: ACCEPTANCE_MODE ? 620 : 920,
    minWidth: ACCEPTANCE_MODE ? 0 : 1024,
    minHeight: ACCEPTANCE_MODE ? 0 : 700,
    show: false,
    title: "JobPilot",
    webPreferences: {
      preload: resources.preloadScript,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      additionalArguments: [
        ...(DEVELOPER_MODE ? ["--jobpilot-developer-mode"] : []),
        ...(ACCEPTANCE_MODE ? ["--jobpilot-legacy-control"] : []),
      ],
    },
  });
  bootstrapUrl = pathToFileURL(resources.bootstrapHtml).href;
  legacyControlUrl = pathToFileURL(resources.controlHtml).href;
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    let allowed =
      url === bootstrapUrl || (ACCEPTANCE_MODE && url === legacyControlUrl);
    allowed ||= isTrustedFrontendDocumentUrl(url, frontendOrigin);
    if (!allowed) event.preventDefault();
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
  const initialResource = ACCEPTANCE_MODE
    ? resources.controlHtml
    : resources.bootstrapHtml;
  void window.loadFile(initialResource).catch(() => {
    console.error("companion_control_page_load_failed");
    window.destroy();
    app.exit(1);
  });
  window.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      window.hide();
      if (!ACCEPTANCE_MODE) {
        showBackgroundNoticeOnce();
        desktopState.update({ safeMessage: "JobPilot 正在后台运行。" });
      }
    }
  });
  return window;
}

function createBossWindow(): BrowserWindow {
  void headlessSearchWorker.cancel().catch(() => undefined);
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
      if (
        !target.username &&
        !target.password &&
        target.origin === BOSS_RUNTIME_ORIGIN
      )
        void window.loadURL(target.href);
    } catch {
      // Invalid and non-allowlisted targets are denied.
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    try {
      const target = new URL(url);
      if (
        target.username ||
        target.password ||
        target.origin !== BOSS_RUNTIME_ORIGIN
      ) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  window.on("show", () => {
    desktopState.update({ bossWindowState: stopped ? "paused" : "visible" });
  });
  window.on("closed", () => {
    suspendBossListCapture();
    stopConnectorPolling();
    connector?.stop();
    connectorState = "stopped";
    connector = null;
    commandExecutor = null;
    bossWindow = null;
    readOnlyMode = false;
    readOnlyPositionContext = null;
    readOnlyNetworkCapture = null;
    desktopState.update({ bossWindowState: "closed", connectorState });
  });
  window.on("hide", suspendBossListCapture);
  window.on("minimize", suspendBossListCapture);
  const updateCapturePage = (
    url: string,
    committed: boolean,
    sameDocument = false,
  ) => {
    if (window !== bossWindow || !listCaptureEnabled || !window.isVisible())
      return;
    diagnosticNavigationEpoch++;
    diagnosticVisibleCards.navigate(url);
    readOnlyNetworkCapture?.navigate(url, committed, sameDocument);
    if (
      !sameDocument &&
      (!URL.canParse(url) || !new URL(url).pathname.startsWith("/job_detail/"))
    )
      readOnlyJobAccessById.clear();
  };
  window.webContents.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument)
      updateCapturePage(event.url, false);
  });
  window.webContents.on("did-navigate", (_event, url) =>
    updateCapturePage(url, true),
  );
  window.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) updateCapturePage(url, true, true);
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
    () => readOnlyNetworkCapture?.getValidatedJobs() ?? null,
  );
  return window;
}

function assertBossWindowOpen(window: BrowserWindow): void {
  if (window !== bossWindow || window.isDestroyed())
    throw new Error("boss_runtime_window_closed");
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
    assertBossWindowOpen(window);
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
  assertBossWindowOpen(window);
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
  const ready = await documentReady();
  assertBossWindowOpen(window);
  if (ready) return;
  const contents = window.webContents;
  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timeout);
      window.off("closed", handleClosed);
      contents.off("did-finish-load", handleFinished);
      contents.off("did-fail-load", handleFailed);
    };
    const handleClosed = (): void => {
      cleanup();
      reject(new Error("boss_runtime_window_closed"));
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
    window.once("closed", handleClosed);
    contents.on("did-finish-load", handleFinished);
    contents.on("did-fail-load", handleFailed);
    void documentReady().then((ready) => {
      if (ready) handleFinished();
    });
  });
  assertBossWindowOpen(window);
  const current = new URL(window.webContents.getURL());
  if (current.origin !== BOSS_RUNTIME_ORIGIN) {
    throw new Error("boss_runtime_origin_not_allowed");
  }
}

function suspendBossListCapture(): void {
  diagnosticVisibleCards.clear();
  captureGeneration += 1;
  listCaptureEnabled = false;
  readOnlyNetworkCapture?.navigate("");
  readOnlyJobAccessById.clear();
}

async function startBossListCapture(window: BrowserWindow): Promise<number> {
  // An explicit reopen of the same window is a new search permission, too.
  const opening = ++captureGeneration;
  if (!window.isVisible()) window.show();
  if (!readOnlyNetworkCapture) {
    readOnlyNetworkCapture = new BossReadOnlyNetworkCapture(
      window.webContents.debugger,
      BOSS_RUNTIME_ORIGIN,
    );
  }
  if (!listCaptureEnabled)
    readOnlyNetworkCapture.navigate(window.webContents.getURL());
  listCaptureEnabled = true;
  await readOnlyNetworkCapture.start();
  assertBossWindowOpen(window);
  return opening;
}

async function openBossReadOnly(): Promise<void> {
  diagnosticVisibleCards.clear();
  if (!client) throw new Error("companion_not_ready");
  assertReadOnlyAccess(client.isPaired());
  stopConnectorPolling();
  connector?.stop();
  commandExecutor = null;
  connectorState = "disabled";
  readOnlyMode = true;
  readOnlyPositionContext = null;
  readOnlyJobAccessById.clear();
  if (!bossWindow) bossWindow = createBossWindow();
  const runtimeWindow = bossWindow;
  await startBossListCapture(runtimeWindow);
  if (
    shouldLoadBossRuntimeOrigin(
      runtimeWindow.webContents.getURL(),
      BOSS_RUNTIME_ORIGIN,
    )
  )
    await loadBossRuntimeOrigin(runtimeWindow);
  assertBossWindowOpen(runtimeWindow);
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
  if (
    !readOnlyMode ||
    !stopped ||
    !bossWindow?.isVisible() ||
    !listCaptureEnabled
  )
    throw new Error("readonly_window_not_open");
  const inspectedWindow = bossWindow;
  const inspectedEpoch = diagnosticNavigationEpoch;
  const inspectedGeneration = captureGeneration;
  const inspectedUrl = bossWindow.webContents.getURL();
  const requireCurrentPage = () => {
    if (
      !readOnlyMode ||
      !stopped ||
      bossWindow !== inspectedWindow ||
      inspectedWindow.isDestroyed() ||
      !inspectedWindow.isVisible() ||
      inspectedWindow.isMinimized() ||
      !listCaptureEnabled ||
      inspectedEpoch !== diagnosticNavigationEpoch ||
      inspectedGeneration !== captureGeneration ||
      inspectedWindow.webContents.getURL() !== inspectedUrl
    )
      throw new Error("readonly_page_changed");
  };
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
    requireCurrentPage();
    jobIndexSummary = splitProbe.summary;
    diagnosticVisibleCards.clear();
    if (
      !jobIndexSummary.ready &&
      readOnlyNetworkCapture?.getValidatedJobs() === null
    )
      diagnosticVisibleCards.store(
        new URL(inspectedUrl),
        splitProbe.visibleCards,
      );
    readOnlyJobAccessById.clear();
    if (jobIndexSummary.ready) {
      for (const record of splitProbe.records) {
        readOnlyJobAccessById.set(record.job_id, record);
      }
    }
  }
  let detailAccess: BossReadOnlyJobAccess | null = null;
  let detailCard:
    import("./connectors/boss/detail-identity").VisibleEmployerCard | null =
    null;
  if (report.page_hint === "detail") {
    try {
      const current = new URL(bossWindow.webContents.getURL());
      const jobId = current.pathname.match(
        /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
      )?.[1];
      detailAccess = jobId ? (readOnlyJobAccessById.get(jobId) ?? null) : null;
      const verified = detailAccess;
      const matches = verified
        ? (readOnlyNetworkCapture?.getLatestJobs() ?? []).filter(
            (job) =>
              job.job_id === verified.job_id &&
              job.security_id === verified.security_id,
          )
        : [];
      const record = matches.length === 1 ? matches[0] : null;
      if (!record) detailAccess = null;
      else
        detailCard = {
          id: record.job_id,
          path: current.pathname,
          title: record.title,
          company: record.company,
        };
      if (!detailAccess) detailCard = diagnosticVisibleCards.get(current);
    } catch {
      detailAccess = null;
      detailCard = null;
    }
  }
  const valueProbe = (await bossWindow.webContents.executeJavaScript(
    createBossReadOnlyValueProbeScript(
      BOSS_RUNTIME_ORIGIN,
      detailAccess,
      detailCard,
      true,
    ),
  )) as BossReadOnlyValueProbe;
  if (valueProbe.search && jobIndexSummary) {
    Object.assign(valueProbe.search, {
      first_disclosed_company_source:
        jobIndexSummary.first_disclosed_company_source,
      first_disclosed_company_matches_link:
        jobIndexSummary.first_disclosed_company_matches_link,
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
      api_network_page_method_counts:
        networkTelemetry?.page_method_counts ?? null,
      api_network_listed_description_count:
        networkTelemetry?.listed_description_count ?? null,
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
  requireCurrentPage();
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
  if (!bossWindow) bossWindow = createBossWindow();
  const runtimeWindow = bossWindow;
  await startBossListCapture(runtimeWindow);
  if (
    shouldLoadBossRuntimeOrigin(
      runtimeWindow.webContents.getURL(),
      BOSS_RUNTIME_ORIGIN,
    )
  )
    await loadBossRuntimeOrigin(runtimeWindow);
  assertBossWindowOpen(runtimeWindow);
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
  assertBossWindowOpen(runtimeWindow);
  ensureCommandExecutor();
  stopped = false;
  readOnlyMode = false;
  readOnlyPositionContext = null;
  connectorState = "ready";
  runtimeWindow.show();
  runtimeWindow.focus();
  desktopState.update({
    connectorState,
    bossWindowState: "ready",
    emergencyStopped: false,
  });
}

async function openBossWorkspace(): Promise<void> {
  if (!client || !client.isPaired())
    throw new Error("desktop_service_not_connected");
  await headlessSearchWorker.reopenLogin();
  if (!bossWindow) bossWindow = createBossWindow();
  const runtimeWindow = bossWindow;
  const opening = await startBossListCapture(runtimeWindow);
  const isCurrent = () => opening === captureGeneration;
  if (!isCurrent()) return;
  if (
    shouldLoadBossRuntimeOrigin(
      runtimeWindow.webContents.getURL(),
      BOSS_RUNTIME_ORIGIN,
    )
  ) {
    await loadBossRuntimeOrigin(runtimeWindow);
  }
  if (!isCurrent()) return;
  assertBossWindowOpen(runtimeWindow);
  runtimeWindow.show();
  runtimeWindow.focus();
  connector?.resumeReadOnly();
  let capability: Awaited<
    ReturnType<BossConnector["detectCapability"]>
  > | null = null;
  try {
    capability =
      (await connector?.detectCapability(() =>
        assertSearchCurrent(isCurrent),
      )) ?? null;
  } catch {
    capability = null;
  }
  if (!isCurrent()) return;
  assertBossWindowOpen(runtimeWindow);
  if (capability?.kind === "captcha" || capability?.kind === "risk_control") {
    headlessSearchWorker.block(false);
    // Revoke before any readiness I/O: later ticks cannot reuse this opening.
    suspendBossListCapture();
    stopConnectorPolling();
    connector?.stop();
    connectorState = capability.kind === "captcha" ? "challenge" : "paused";
    desktopState.update({ connectorState, bossWindowState: "paused" });
    return;
  }
  if (capability?.kind === "login_required") {
    stopConnectorPolling();
    connectorState = "login_required";
    desktopState.update({
      connectorState,
      bossWindowState: "login_required",
      safeMessage: "请在 BOSS 工作区完成登录或验证。",
    });
    return;
  }
  const readiness = await client.readiness();
  if (!isCurrent()) return;
  assertBossWindowOpen(runtimeWindow);
  desktopState.update({
    emergencyStopped: Boolean(readiness.emergency_stopped),
  });
  if (
    readiness.enabled &&
    readiness.configured &&
    readiness.local_compatibility_override &&
    BOSS_AUTOMATION_WRITES_ENABLED &&
    capability &&
    capability.kind !== "unknown"
  ) {
    connector?.resume();
    ensureCommandExecutor();
    stopped = false;
    connectorState = "ready";
    desktopState.update({
      connectorState,
      bossWindowState: "ready",
      safeMessage: null,
    });
  } else {
    stopConnectorPolling();
    connector?.stop();
    connectorState = "paused";
    desktopState.update({ connectorState, bossWindowState: "paused" });
  }
}

async function emergencyStop(): Promise<void> {
  const headlessStopped = headlessSearchWorker.cancel();
  suspendBossListCapture();
  stopConnectorPolling();
  connector?.stop();
  connectorState = "stopped";
  desktopState.update({
    connectorState,
    emergencyStopped: true,
    bossWindowState: bossWindow?.isVisible()
      ? "paused"
      : bossWindow
        ? "hidden"
        : "closed",
  });
  try {
    const response = await fetch(
      `${ACCEPTANCE_MODE ? BACKEND_ORIGIN : frontendOrigin}/api/automation/emergency-stop`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stopped: true }),
      },
    );
    if (!response.ok) throw new Error("emergency_stop_backend_failed");
  } catch {
    backendState = "后端不可用；本地停止仍然有效";
  }
  await headlessStopped;
}

function stopConnectorPolling(): void {
  stopped = true;
  pollingGeneration += 1;
  connectorPageScheduler.cancelPending();
}

// Bind one search to this opening of the visible workspace. A hide/takeover
// followed by a reopen cannot revive an old claim or the rest of its batch.
function bindSearchWindow(): () => boolean {
  const window = bossWindow;
  const generation = pollingGeneration;
  const capture = captureGeneration;
  return () =>
    !!window &&
    window === bossWindow &&
    !window.isDestroyed() &&
    window.isVisible() &&
    !window.isMinimized() &&
    listCaptureEnabled &&
    generation === pollingGeneration &&
    capture === captureGeneration &&
    !isQuitting &&
    !desktopState.get().emergencyStopped;
}

function assertSearchCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) throw new Error("search_window_revoked");
}

async function pollHeadlessSearch(): Promise<void> {
  const activeClient = client;
  if (!activeClient) return;
  await headlessSearchWorker.poll(
    activeClient,
    () =>
      client === activeClient &&
      !bossWindow &&
      !isQuitting &&
      !desktopState.get().emergencyStopped,
  );
}

async function goalSearchTick(): Promise<void> {
  if (!bossWindow) {
    await pollHeadlessSearch();
    return;
  }
  if (
    !stopped ||
    isQuitting ||
    !client ||
    !connector ||
    !listCaptureEnabled ||
    !bossWindow?.isVisible()
  )
    return;
  const activeClient = client;
  const activeConnector = connector;
  const windowCurrent = bindSearchWindow();
  const isCurrent = () =>
    stopped &&
    windowCurrent() &&
    client === activeClient &&
    connector === activeConnector;
  const stopForAccessCheck = () => {
    if (!isCurrent()) return;
    headlessSearchWorker.block(false);
    // Revoke this opening, not just this tick. A cleared challenge is not
    // permission to resume claiming tasks; the user must reopen the workspace.
    suspendBossListCapture();
    activeConnector.stop();
    connectorState = "paused";
  };
  await connectorPageScheduler.poll("command", isCurrent, async () => {
    try {
      const capability = await activeConnector.detectCapability(() =>
        assertSearchCurrent(isCurrent),
      );
      if (!isCurrent()) return;
      if (capability.kind === "captcha" || capability.kind === "risk_control") {
        stopForAccessCheck();
        return;
      }
      if (capability.kind === "login_required" || capability.kind === "unknown")
        return;
      const command = await activeClient.claim(true);
      if (!command || command.kind !== "open_search") return;
      if (!isCurrent()) {
        await activeClient.result(
          command.id,
          "failed",
          "connector_fail_closed:search_window_revoked",
        );
        return;
      }
      activeConnector.resumeReadOnly();
      ensureCommandExecutor();
      await commandExecutor?.execute(command, isCurrent, stopForAccessCheck);
    } catch {
      /* Persisted command lease settles uncertainty on the backend. */
    }
  });
}

async function commandTick(): Promise<void> {
  if (stopped || isQuitting || !client || !connector || !commandExecutor)
    return;
  const activeClient = client;
  const activeConnector = connector;
  const activeExecutor = commandExecutor;
  const generation = pollingGeneration;
  const opening = captureGeneration;
  const windowCurrent = bindSearchWindow();
  const isCurrent = () =>
    !stopped &&
    !isQuitting &&
    generation === pollingGeneration &&
    client === activeClient &&
    connector === activeConnector &&
    commandExecutor === activeExecutor;
  await connectorPageScheduler.poll("command", isCurrent, async () => {
    let search = false;
    try {
      const command = await activeClient.claim();
      if (!isCurrent()) {
        if (command?.kind === "open_search")
          await activeClient.result(
            command.id,
            "failed",
            "connector_fail_closed:search_window_revoked",
          );
        return;
      }
      backendState = "已连接";
      if (!command) return;
      search = command.kind === "open_search";
      const searchCurrent = () => isCurrent() && windowCurrent();
      const outcome = await activeExecutor.execute(
        command,
        searchCurrent,
        () => {
          if (!searchCurrent()) return;
          headlessSearchWorker.block(false);
          suspendBossListCapture();
          stopConnectorPolling();
          activeConnector.stop();
          connectorState = "paused";
        },
      );
      if (
        outcome.shouldPause &&
        (!search || (isCurrent() && opening === captureGeneration)) &&
        client === activeClient &&
        connector === activeConnector
      ) {
        stopConnectorPolling();
        activeConnector.stop();
        connectorState = "paused";
      }
    } catch {
      if (!isCurrent() || (search && opening !== captureGeneration)) return;
      backendState = "后端或认证不可用";
      stopConnectorPolling();
      activeConnector.stop();
      desktopState.update({
        phase: "recoverable_error",
        backendReady: false,
        desktopConnected: false,
        connectorState: "stopped",
        safeMessage: "桌面服务连接失败；已停止领取新的自动化动作。",
        availableActions: ["retry"],
      });
    }
  });
}

async function heartbeatTick(): Promise<void> {
  if (
    heartbeatBusy ||
    isQuitting ||
    !client ||
    !desktopState.get().desktopConnected
  )
    return;
  heartbeatBusy = true;
  const activeClient = client;
  const activeConnector = connector;
  const generation = pollingGeneration;
  const opening = captureGeneration;
  const isSameConnection = () =>
    !isQuitting && client === activeClient && connector === activeConnector;
  const isCurrent = () =>
    isSameConnection() &&
    generation === pollingGeneration &&
    opening === captureGeneration;
  try {
    if (!LOCAL_BOSS_COMPATIBLE) {
      stopConnectorPolling();
      activeConnector?.stop();
      connectorState = "incompatible";
      await activeClient.heartbeat(
        connectorState,
        "local_compatibility_override",
      );
      backendState = "已连接";
      return;
    }
    const scheduledCapability =
      activeConnector && !stopped
        ? await connectorPageScheduler.poll(
            "heartbeat",
            () => !stopped && isCurrent(),
            () =>
              activeConnector.detectCapability(() =>
                assertSearchCurrent(isCurrent),
              ),
          )
        : null;
    if (!isCurrent() || (scheduledCapability && !scheduledCapability.ran))
      return;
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
        if (
          capability.kind === "captcha" ||
          capability.kind === "risk_control"
        ) {
          headlessSearchWorker.block(false);
          suspendBossListCapture();
        }
        stopConnectorPolling();
        activeConnector?.stop();
      }
    }
    const reportedGeneration = pollingGeneration;
    const reportedOpening = captureGeneration;
    await activeClient.heartbeat(connectorState, capability?.reason);
    const currentReadiness = await activeClient.readiness();
    if (
      !isSameConnection() ||
      reportedGeneration !== pollingGeneration ||
      reportedOpening !== captureGeneration
    )
      return;
    backendState = "已连接";
    desktopState.update({
      phase: "ready",
      backendReady: true,
      desktopConnected: true,
      connectorState,
      emergencyStopped: Boolean(currentReadiness.emergency_stopped),
      safeMessage: null,
      availableActions: [],
      bossWindowState:
        connectorState === "login_required"
          ? "login_required"
          : connectorState === "ready" && bossWindow?.isVisible()
            ? "ready"
            : bossWindow
              ? bossWindow.isVisible()
                ? "paused"
                : "hidden"
              : "closed",
    });
  } catch {
    if (!isCurrent()) return;
    backendState = "后端或认证不可用";
    if (connector) connector.stop();
    stopConnectorPolling();
    desktopState.update({
      phase: "recoverable_error",
      backendReady: false,
      desktopConnected: false,
      connectorState: "stopped",
      safeMessage: "桌面服务连接失败；已停止领取新的自动化动作。",
      availableActions: ["retry"],
    });
  } finally {
    heartbeatBusy = false;
  }
}

async function messageSyncTick(): Promise<void> {
  if (stopped || isQuitting || !client || !connector || !commandExecutor)
    return;
  const activeClient = client;
  const activeConnector = connector;
  const activeExecutor = commandExecutor;
  const generation = pollingGeneration;
  const isCurrent = () =>
    !stopped &&
    !isQuitting &&
    generation === pollingGeneration &&
    client === activeClient &&
    connector === activeConnector &&
    commandExecutor === activeExecutor;
  await connectorPageScheduler.poll("message", isCurrent, async () => {
    try {
      await activeExecutor.syncVisible();
    } catch {
      if (!isCurrent()) return;
      stopConnectorPolling();
      activeConnector.stop();
      connectorState = "incompatible";
      await activeClient
        .event(randomUUID(), "connector_paused", {
          state: "incompatible",
          reason_code: "message_sync_fail_closed",
        })
        .catch(() => undefined);
    }
  });
}

async function notificationTick(): Promise<void> {
  if (notificationBusy || !client || !desktopState.get().desktopConnected)
    return;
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

function isTrustedMainSender(event: IpcMainInvokeEvent): boolean {
  if (!controlWindow || controlWindow.isDestroyed()) return false;
  const senderFrame = event.senderFrame;
  if (!senderFrame) return false;
  return isTrustedDesktopSender({
    senderId: event.sender.id,
    mainWindowId: controlWindow.webContents.id,
    isMainFrame: senderFrame === event.sender.mainFrame,
    senderUrl: senderFrame.url,
    bootstrapUrl,
    legacyControlUrl,
    frontendOrigin,
    legacyControlAllowed: ACCEPTANCE_MODE,
  });
}

function handleTrusted(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isTrustedMainSender(event))
      throw new Error("desktop_ipc_sender_denied");
    return handler(event, ...args);
  });
}

async function clearBossSession(): Promise<void> {
  headlessSearchWorker.block();
  const headlessStopped = headlessSearchWorker.cancel();
  suspendBossListCapture();
  stopConnectorPolling();
  connector?.stop();
  await headlessStopped;
  await clearBossSessionData(
    session.fromPartition(BOSS_PARTITION, { cache: true }),
  );
  messageSyncCursor.clear();
  commandExecutor = null;
  bossWindow?.destroy();
  await client
    ?.event(randomUUID(), "session_cleared", {})
    .catch(() => undefined);
  connectorState = "disabled";
  readOnlyMode = false;
  readOnlyPositionContext = null;
  desktopState.update({ connectorState, bossWindowState: "closed" });
}

function takeOverBoss(): void {
  headlessSearchWorker.block();
  suspendBossListCapture();
  stopConnectorPolling();
  connector?.takeOver();
  connectorState = "paused";
  desktopState.update({ connectorState, bossWindowState: "paused" });
}

function setAutostartValue(enabled: unknown): void {
  if (typeof enabled !== "boolean") throw new Error("autostart_value_invalid");
  app.setLoginItemSettings({ openAtLogin: enabled });
}

function assertDeveloperMode(): void {
  if (!DEVELOPER_MODE) throw new Error("developer_mode_required");
}

function desktopProjectOverride(): string | undefined {
  if (!DESKTOP_TEST_MODE) return undefined;
  const value = process.env.JOBPILOT_DESKTOP_PROJECT;
  return value && /^jobpilot-spec003-(?:impl|acceptance)$/u.test(value)
    ? value
    : undefined;
}

async function productDataVolumeExists(): Promise<boolean | null> {
  if (!configuredRuntime) return null;
  const project =
    desktopProjectOverride() ?? configuredRuntime.manifest.compose_project;
  const volumeName = `${project}_postgres_data`;
  let volumeOutput = "";
  try {
    const result = await new SpawnProcessRunner().run(
      "docker",
      [
        "volume",
        "ls",
        "--filter",
        `name=^${volumeName}$`,
        "--format",
        "{{.Name}}",
      ],
      configuredRuntime.runtimeDirectory,
    );
    volumeOutput = result.stdout;
  } catch {
    return null;
  }
  const volumeExists = volumeOutput
    .split(/\r?\n/u)
    .some((line) => line.trim() === volumeName);
  volumeOutput = "";
  return volumeExists;
}

async function prepareRuntimeConfiguration(): Promise<void> {
  if (!configuredRuntime) throw new Error("runtime_manifest_unreadable");
  if (configuredRuntime.manifest.runtime_kind === "standalone") return;
  if (existsSync(runtimeEnvironmentPath)) {
    assertRuntimeConfig(runtimeEnvironmentPath);
    if (app.isPackaged) {
      legacyRuntimeDetected = (await productDataVolumeExists()) === true;
    }
    return;
  }
  if (!app.isPackaged) {
    runtimeEnvironmentPath = path.join(
      configuredRuntime.runtimeDirectory,
      ".env.example",
    );
    assertRuntimeConfig(runtimeEnvironmentPath);
    return;
  }

  const volumeExists = await productDataVolumeExists();
  if (volumeExists === null) throw new Error("docker_unavailable");
  legacyRuntimeDetected = volumeExists;
  if (volumeExists) throw new Error("legacy_runtime_config_required");
  createPackagedRuntimeConfig(
    configuredRuntime.environmentTemplatePath,
    runtimeEnvironmentPath,
  );
}

function showRuntimeConfigurationFailure(error: unknown): void {
  const raw = error instanceof Error ? error.message : "";
  const errorCode = /^[a-z0-9_]{1,80}$/u.test(raw)
    ? raw
    : "runtime_configuration_invalid";
  const canImport =
    app.isPackaged &&
    [
      "legacy_runtime_config_required",
      "runtime_config_incomplete",
      "runtime_config_unreadable",
      "runtime_config_invalid",
      "runtime_config_database_invalid",
      "runtime_config_import_failed",
      "runtime_config_source_invalid",
    ].includes(errorCode);
  const isDockerUnavailable = errorCode === "docker_unavailable";
  desktopState.update({
    phase: "recoverable_error",
    errorCode,
    safeMessage: isDockerUnavailable
      ? "Docker Desktop 未启动或不可用。请启动 Docker Desktop 后重试。"
      : canImport
        ? "检测到现有 JobPilot 数据，但没有可验证的运行配置。请明确选择原有 .env；现有数据不会被覆盖。"
        : "JobPilot 运行配置缺失或无效。请恢复原配置后重试，现有数据未被修改。",
    availableActions: isDockerUnavailable
      ? ["retry", "quit"]
      : canImport
        ? ["import_legacy_config", "quit"]
        : ["quit"],
  });
}

async function initializeDesktopRuntimeOnce(): Promise<void> {
  if (!configuredRuntime || !client) return;
  try {
    await prepareRuntimeConfiguration();
  } catch (error) {
    showRuntimeConfigurationFailure(error);
    return;
  }
  if (!runtimeManager) {
    const activeClient = client;
    const projectOverride = desktopProjectOverride();
    const RuntimeManager =
      configuredRuntime.manifest.runtime_kind === "standalone"
        ? StandaloneRuntimeManager
        : DesktopRuntimeManager;
    runtimeManager = new RuntimeManager({
      runtime: configuredRuntime,
      environmentPath: runtimeEnvironmentPath,
      deviceId: getDeviceId(),
      state: desktopState,
      authentication: {
        authenticateExisting: async () => {
          const readiness = await activeClient.readiness();
          backendState = "已连接";
          connectorState = readiness.connector_state;
          desktopState.update({
            connectorState,
            emergencyStopped: Boolean(readiness.emergency_stopped),
          });
        },
        acceptProvisioned: (value) => {
          activeClient.acceptProvisioned(value);
        },
      },
      ...(legacyRuntimeDetected
        ? { recoveryActions: ["import_legacy_config"] }
        : {}),
      ...(projectOverride
        ? {
            projectOverride,
            allowIsolatedProject: true,
          }
        : {}),
    });
  }
  await runtimeManager.start();
}

function initializeDesktopRuntime(): Promise<void> {
  if (!runtimeInitialization) {
    runtimeInitialization = initializeDesktopRuntimeOnce().finally(() => {
      runtimeInitialization = null;
    });
  }
  return runtimeInitialization;
}

async function retryDesktopRuntime(): Promise<void> {
  if (runtimeManager) {
    await runtimeManager.retry();
    return;
  }
  await initializeDesktopRuntime();
}

async function importLegacyRuntimeConfiguration(): Promise<boolean> {
  if (
    !app.isPackaged ||
    !configuredRuntime ||
    !desktopState.get().availableActions.includes("import_legacy_config")
  ) {
    throw new Error("runtime_config_import_not_allowed");
  }
  let trustedCandidates: string[] = [];
  try {
    const result = await new SpawnProcessRunner().run(
      "docker",
      [
        "ps",
        "--all",
        "--filter",
        "label=com.docker.compose.project=jobpilot",
        "--format",
        '{{.Label "com.docker.compose.project.working_dir"}}',
      ],
      configuredRuntime.runtimeDirectory,
    );
    trustedCandidates = legacyRuntimeConfigCandidates(result.stdout);
  } catch {
    trustedCandidates = [];
  }
  const options: Electron.OpenDialogOptions = {
    title: "选择原有 JobPilot 配置",
    buttonLabel: "确认导入",
    properties: ["openFile"],
    ...(trustedCandidates[0] ? { defaultPath: trustedCandidates[0] } : {}),
  };
  const result = controlWindow
    ? await dialog.showOpenDialog(controlWindow, options)
    : await dialog.showOpenDialog(options);
  const [selectedFile] = result.filePaths;
  if (result.canceled || !selectedFile || result.filePaths.length !== 1) {
    return false;
  }
  const selectedPath = path.resolve(selectedFile);
  const recognized = trustedCandidates.some(
    (candidate) =>
      path.resolve(candidate).toLowerCase() === selectedPath.toLowerCase(),
  );
  const confirmation = controlWindow
    ? await dialog.showMessageBox(controlWindow, {
        type: "warning",
        buttons: ["导入配置", "取消"],
        defaultId: 1,
        cancelId: 1,
        message: "确认使用这份原有 JobPilot 配置？",
        detail: `来源目录：${path.dirname(selectedPath)}\n${
          recognized
            ? "该目录与当前 JobPilot Compose 标签一致。"
            : "未从当前容器标签确认该目录；只会在本机导入，并由数据库密钥指纹再次校验。"
        }`,
      })
    : await dialog.showMessageBox({
        type: "warning",
        buttons: ["导入配置", "取消"],
        defaultId: 1,
        cancelId: 1,
        message: "确认使用这份原有 JobPilot 配置？",
        detail: `来源目录：${path.dirname(selectedPath)}\n${
          recognized
            ? "该目录与当前 JobPilot Compose 标签一致。"
            : "未从当前容器标签确认该目录；只会在本机导入，并由数据库密钥指纹再次校验。"
        }`,
      });
  if (confirmation.response !== 0) return false;
  try {
    importRuntimeConfig(selectedPath, runtimeEnvironmentPath);
  } catch (error) {
    showRuntimeConfigurationFailure(error);
    return false;
  }
  await initializeDesktopRuntime().catch(() => undefined);
  return true;
}

function registerIpc(): void {
  handleTrusted("desktop:select-attachment", async (_event, conversationId) => {
    if (
      typeof conversationId !== "string" ||
      !/^[0-9a-f-]{36}$/iu.test(conversationId) ||
      !client ||
      !controlWindow
    )
      throw new Error("attachment_selection_invalid");
    const result = await dialog.showOpenDialog(controlWindow, {
      properties: ["openFile"],
      title: "选择本次发送的附件",
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    const filePath = result.filePaths[0]!;
    const version =
      "sha256:" +
      createHash("sha256").update(readFileSync(filePath)).digest("hex");
    const approval = await client.prepareAttachment(
      conversationId,
      filePath,
      version,
    );
    return {
      id: approval.id,
      summary: approval.summary,
      fileName: path.basename(filePath),
    };
  });

  handleTrusted("desktop:get-state", () => desktopState.get());
  handleTrusted("desktop:retry-core", retryDesktopRuntime);
  handleTrusted(
    "desktop:import-legacy-config",
    importLegacyRuntimeConfiguration,
  );
  handleTrusted("desktop:open-boss", openBossWorkspace);
  handleTrusted("desktop:take-over-boss", takeOverBoss);
  handleTrusted("desktop:clear-boss-session", clearBossSession);
  handleTrusted("desktop:emergency-stop", emergencyStop);
  handleTrusted(
    "desktop:get-autostart",
    () => app.getLoginItemSettings().openAtLogin,
  );
  handleTrusted("desktop:set-autostart", (_event, enabled) => {
    setAutostartValue(enabled);
  });
  handleTrusted("desktop:quit", () => runSafeQuit());
  handleTrusted("desktop:developer-open-readonly", () => {
    assertDeveloperMode();
    return openBossReadOnly();
  });
  handleTrusted("desktop:developer-inspect-readonly", () => {
    assertDeveloperMode();
    return inspectBossReadOnly();
  });
  handleTrusted("desktop:developer-sync-readonly", () => {
    assertDeveloperMode();
    return syncBossReadOnly();
  });

  handleTrusted("control:status", () => ({
    paired: client?.isPaired() ?? false,
    stopped,
    connectorState,
    backendState,
    readOnlyMode,
  }));
  handleTrusted("control:pair", async (_event, code) => {
    if (!ACCEPTANCE_MODE) throw new Error("manual_pairing_disabled");
    if (typeof code !== "string" || !/^\d{6}$/u.test(code))
      throw new Error("pairing_code_invalid");
    if (!client) throw new Error("backend_client_missing");
    await client.pair(code, "Windows 11 Companion");
    backendState = "已连接";
  });
  handleTrusted("control:open-boss-readonly", () => {
    if (!ACCEPTANCE_MODE && !DEVELOPER_MODE)
      throw new Error("developer_mode_required");
    return openBossReadOnly();
  });
  handleTrusted("control:inspect-boss-readonly", () => {
    if (!ACCEPTANCE_MODE && !DEVELOPER_MODE)
      throw new Error("developer_mode_required");
    return inspectBossReadOnly();
  });
  handleTrusted("control:sync-boss-readonly", () => {
    if (!ACCEPTANCE_MODE && !DEVELOPER_MODE)
      throw new Error("developer_mode_required");
    return syncBossReadOnly();
  });
  handleTrusted("control:open-boss", openBoss);
  handleTrusted("control:take-over", takeOverBoss);
  handleTrusted("control:clear-session", clearBossSession);
  handleTrusted("control:emergency-stop", emergencyStop);
  handleTrusted("control:open-web", () => {
    throw new Error("external_web_entry_removed");
  });
  handleTrusted("control:set-autostart", (_event, enabled) => {
    setAutostartValue(enabled);
  });
}

async function runSafeQuit(): Promise<void> {
  if (safeQuitStarted) return;
  safeQuitStarted = true;
  const headlessStopped = headlessSearchWorker.cancel();
  suspendBossListCapture();
  isQuitting = true;
  stopConnectorPolling();
  desktopState.update({
    phase: "quiescing",
    desktopConnected: false,
    safeMessage: "正在安全结束进行中的自动化动作…",
    availableActions: [],
  });
  await headlessStopped;
  await connectorPageScheduler.waitForIdle();
  connector?.stop();
  if (client?.isPaired()) {
    try {
      await client.revoke();
    } catch {
      safeQuitStarted = false;
      isQuitting = false;
      desktopState.update({
        phase: "recoverable_error",
        errorCode: "desktop_revoke_failed",
        safeMessage: "桌面服务连接尚未安全撤销。请恢复业务核心后重试退出。",
        availableActions: ["retry", "quit"],
      });
      controlWindow?.show();
      return;
    }
  }
  bossWindow?.destroy();
  try {
    await runtimeManager?.stop();
  } catch {
    safeQuitStarted = false;
    isQuitting = false;
    desktopState.update({
      phase: "recoverable_error",
      errorCode: "core_stop_failed",
      safeMessage: "JobPilot 业务核心未能安全停止。请重试退出或打开诊断。",
      availableActions: ["quit"],
    });
    controlWindow?.show();
    return;
  }
  controlWindow?.destroy();
  tray?.destroy();
  tray = null;
  app.exit(0);
}

function createTray(): Tray {
  const pixel = nativeImage.createFromBuffer(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIElEQVR4nGNkYPj/n4ECwESJ5lEDRg0YNYDRAGrAAQBdVgIfR9TQWQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const result = new Tray(pixel);
  result.setToolTip("JobPilot");
  trayActions = new Map([
    [
      "打开 JobPilot",
      () => {
        controlWindow?.show();
        controlWindow?.focus();
      },
    ],
    ["打开/返回 BOSS 工作区", () => void openBossWorkspace()],
    ["紧急停止", () => void emergencyStop()],
    ["退出 JobPilot", () => void runSafeQuit()],
  ]);
  trayMenu = Menu.buildFromTemplate([
    {
      label: "打开 JobPilot",
      click: () => trayActions.get("打开 JobPilot")?.(),
    },
    {
      label: "打开/返回 BOSS 工作区",
      click: () => trayActions.get("打开/返回 BOSS 工作区")?.(),
    },
    { label: "紧急停止", click: () => trayActions.get("紧急停止")?.() },
    { type: "separator" },
    {
      label: "退出 JobPilot",
      click: () => trayActions.get("退出 JobPilot")?.(),
    },
  ]);
  result.setContextMenu(trayMenu);
  result.on("double-click", () => controlWindow?.show());
  return result;
}

void app
  .whenReady()
  .then(() => {
    Menu.setApplicationMenu(null);
    let runtimeSetupError: string | null = null;
    if (!ACCEPTANCE_MODE) {
      try {
        const runtimeDirectory = resolveRuntimeDirectory(
          app.getAppPath(),
          app.isPackaged,
          process.resourcesPath,
        );
        configuredRuntime = loadRuntimeManifest(
          runtimeDirectory,
          app.isPackaged
            ? "runtime-manifest.json"
            : "runtime-manifest.source.json",
        );
        if (
          DESKTOP_TEST_MODE &&
          configuredRuntime.manifest.runtime_kind === "standalone"
        ) {
          const testPort = process.env.JOBPILOT_STANDALONE_TEST_PORT;
          if (!testPort || !/^1809[6-9]$/u.test(testPort))
            throw new Error("standalone_test_port_invalid");
          configuredRuntime.manifest.frontend_origin = `http://127.0.0.1:${testPort}`;
        }
        frontendOrigin = configuredRuntime.manifest.frontend_origin;
        runtimeEnvironmentPath = app.isPackaged
          ? path.join(app.getPath("userData"), "runtime", ".env")
          : path.join(runtimeDirectory, ".env");
      } catch (error) {
        configuredRuntime = null;
        runtimeSetupError =
          error instanceof Error && /^[a-z0-9_]{1,80}$/u.test(error.message)
            ? error.message
            : "runtime_configuration_invalid";
      }
    }
    const credentialPath = path.join(
      app.getPath("userData"),
      "companion-refresh.bin",
    );
    client = new BackendClient(
      ACCEPTANCE_MODE ? BACKEND_ORIGIN : frontendOrigin,
      getDeviceId(),
      new SafeCredentialStore(credentialPath),
    );
    registerIpc();
    controlWindow = createControlWindow();
    const desktopWindowPresenter = new DesktopWindowStatePresenter(
      {
        isDestroyed: () => !controlWindow || controlWindow.isDestroyed(),
        currentUrl: () => controlWindow?.webContents.getURL() ?? "",
        sendState: (state) => {
          controlWindow?.webContents.send("desktop:state", state);
        },
        loadFrontend: (url) =>
          controlWindow?.loadURL(url) ??
          Promise.reject(new Error("desktop_window_missing")),
      },
      frontendOrigin,
      ACCEPTANCE_MODE,
      () => {
        desktopState.update({
          phase: "recoverable_error",
          errorCode: "frontend_navigation_failed",
          safeMessage: "JobPilot 界面加载失败。请重试。",
          availableActions: ["retry", "quit"],
        });
      },
      configuredRuntime?.manifest.runtime_kind === "standalone"
        ? bootstrapUrl
        : undefined,
    );
    desktopState.subscribe((state) => {
      desktopWindowPresenter.present(state);
    });
    tray = createTray();
    if (DESKTOP_TEST_MODE) {
      (
        globalThis as typeof globalThis & {
          __jobpilotDesktopTest?: {
            trayLabels(): string[];
            invokeTray(label: string): boolean;
          };
        }
      ).__jobpilotDesktopTest = {
        trayLabels: () =>
          trayMenu?.items
            .filter((item) => item.type !== "separator")
            .map((item) => item.label) ?? [],
        invokeTray: (label) => {
          const action = trayActions.get(label);
          if (!action) return false;
          action();
          return true;
        },
      };
    }
    setInterval(() => {
      void commandTick();
      void goalSearchTick();
    }, COMMAND_INTERVAL_MS);
    setInterval(() => void heartbeatTick(), HEARTBEAT_INTERVAL_MS);
    setInterval(() => void messageSyncTick(), MESSAGE_SYNC_INTERVAL_MS);
    setInterval(() => void notificationTick(), NOTIFICATION_INTERVAL_MS);
    controlWindow.show();
    if (runtimeSetupError) {
      showRuntimeConfigurationFailure(new Error(runtimeSetupError));
    } else if (configuredRuntime) {
      void initializeDesktopRuntime().catch(() => undefined);
    }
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
            stopConnectorPolling();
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

app.on("second-instance", () => {
  controlWindow?.show();
  controlWindow?.focus();
});

app.on("before-quit", () => {
  isQuitting = true;
  stopConnectorPolling();
  connector?.stop();
  tray?.destroy();
  tray = null;
});
