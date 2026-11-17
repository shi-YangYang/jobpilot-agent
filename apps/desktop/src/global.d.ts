import type { DesktopState } from "./desktop-state";
import type {
  ControlStatus,
  ReadOnlyDiagnosticSummary,
  ReadOnlySyncSummary,
} from "./preload";

export interface DesktopBridge {
  developerMode: boolean;
  getState(): Promise<DesktopState>;
  subscribeState(listener: (state: DesktopState) => void): () => void;
  retryCore(): Promise<void>;
  importLegacyConfig(): Promise<boolean>;
  selectAttachment(
    conversationId: string,
  ): Promise<{ id: string; summary: string; fileName: string } | null>;
  openBoss(): Promise<void>;
  takeOverBoss(): Promise<void>;
  clearBossSession(): Promise<void>;
  emergencyStop(): Promise<void>;
  getAutostart(): Promise<boolean>;
  setAutostart(enabled: boolean): Promise<void>;
  quit(): Promise<void>;
  openReadOnlyDiagnostics?(): Promise<void>;
  inspectBossReadOnly?(): Promise<ReadOnlyDiagnosticSummary>;
  syncBossReadOnly?(): Promise<ReadOnlySyncSummary>;
}

declare global {
  interface Window {
    jobpilotDesktop: DesktopBridge;
    jobpilot: {
      status(): Promise<ControlStatus>;
      pair(code: string): Promise<void>;
      openBossReadOnly(): Promise<void>;
      inspectBossReadOnly(): Promise<ReadOnlyDiagnosticSummary>;
      syncBossReadOnly(): Promise<ReadOnlySyncSummary>;
      selectAttachment(
        conversationId: string,
      ): Promise<{ id: string; summary: string; fileName: string } | null>;
      openBoss(): Promise<void>;
      takeOver(): Promise<void>;
      clearSession(): Promise<void>;
      emergencyStop(): Promise<void>;
      openWeb(): Promise<void>;
      setAutostart(enabled: boolean): Promise<void>;
    };
  }
}

export {};
