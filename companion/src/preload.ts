import { contextBridge, ipcRenderer } from "electron";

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
