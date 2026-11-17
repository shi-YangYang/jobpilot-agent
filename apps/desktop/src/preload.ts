import { contextBridge, ipcRenderer } from "electron";

import type { DesktopState } from "./desktop-state";

export interface ControlStatus {
  paired: boolean;
  stopped: boolean;
  connectorState: string;
  backendState: string;
  readOnlyMode: boolean;
}

export interface ReadOnlyDiagnosticSummary {
  pageHint:
    "search" | "detail" | "conversation" | "login" | "verification" | "unknown";
  pathPattern: string;
  reportPath: string;
  adapterReady: boolean;
  adapterReason: string;
  valueReady: boolean;
  valueReason: string;
  capturedAt: string;
}

export interface ReadOnlySyncSummary {
  pageHint: "search" | "detail" | "conversation";
  recordsRead: number;
  recordsSynced: number;
  status: "indexed" | "synced";
}

const developerMode = process.argv.includes("--jobpilot-developer-mode");

const desktopBridge = {
  developerMode,
  selectAttachment: (
    conversationId: string,
  ): Promise<{ id: string; summary: string; fileName: string } | null> =>
    ipcRenderer.invoke("desktop:select-attachment", conversationId),
  getState: (): Promise<DesktopState> =>
    ipcRenderer.invoke("desktop:get-state"),
  subscribeState: (listener: (state: DesktopState) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      state: DesktopState,
    ): void => {
      listener(state);
    };
    ipcRenderer.on("desktop:state", handler);
    return () => ipcRenderer.removeListener("desktop:state", handler);
  },
  retryCore: (): Promise<void> => ipcRenderer.invoke("desktop:retry-core"),
  importLegacyConfig: (): Promise<boolean> =>
    ipcRenderer.invoke("desktop:import-legacy-config"),
  openBoss: (): Promise<void> => ipcRenderer.invoke("desktop:open-boss"),
  takeOverBoss: (): Promise<void> =>
    ipcRenderer.invoke("desktop:take-over-boss"),
  clearBossSession: (): Promise<void> =>
    ipcRenderer.invoke("desktop:clear-boss-session"),
  emergencyStop: (): Promise<void> =>
    ipcRenderer.invoke("desktop:emergency-stop"),
  getAutostart: (): Promise<boolean> =>
    ipcRenderer.invoke("desktop:get-autostart"),
  setAutostart: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke("desktop:set-autostart", enabled),
  quit: (): Promise<void> => ipcRenderer.invoke("desktop:quit"),
  ...(developerMode
    ? {
        openReadOnlyDiagnostics: (): Promise<void> =>
          ipcRenderer.invoke("desktop:developer-open-readonly"),
        inspectBossReadOnly: (): Promise<ReadOnlyDiagnosticSummary> =>
          ipcRenderer.invoke("desktop:developer-inspect-readonly"),
        syncBossReadOnly: (): Promise<ReadOnlySyncSummary> =>
          ipcRenderer.invoke("desktop:developer-sync-readonly"),
      }
    : {}),
};

contextBridge.exposeInMainWorld("jobpilotDesktop", desktopBridge);

// Spec 002 synthetic and live maintenance harness compatibility. Formal IPC
// authorization still rejects pairing, external Web and diagnostics.
if (process.argv.includes("--jobpilot-legacy-control")) {
  contextBridge.exposeInMainWorld("jobpilot", {
    status: (): Promise<ControlStatus> => ipcRenderer.invoke("control:status"),
    pair: (code: string): Promise<void> =>
      ipcRenderer.invoke("control:pair", code),
    openBossReadOnly: (): Promise<void> =>
      ipcRenderer.invoke("control:open-boss-readonly"),
    inspectBossReadOnly: (): Promise<ReadOnlyDiagnosticSummary> =>
      ipcRenderer.invoke("control:inspect-boss-readonly"),
    syncBossReadOnly: (): Promise<ReadOnlySyncSummary> =>
      ipcRenderer.invoke("control:sync-boss-readonly"),
    openBoss: (): Promise<void> => ipcRenderer.invoke("control:open-boss"),
    takeOver: (): Promise<void> => ipcRenderer.invoke("control:take-over"),
    clearSession: (): Promise<void> =>
      ipcRenderer.invoke("control:clear-session"),
    emergencyStop: (): Promise<void> =>
      ipcRenderer.invoke("control:emergency-stop"),
    openWeb: (): Promise<void> => ipcRenderer.invoke("control:open-web"),
    setAutostart: (enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("control:set-autostart", enabled),
  });
}
