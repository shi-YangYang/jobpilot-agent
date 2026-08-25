import type {
  ControlStatus,
  ReadOnlyDiagnosticSummary,
  ReadOnlySyncSummary,
} from "./preload";

declare global {
  interface Window {
    jobpilot: {
      status(): Promise<ControlStatus>;
      pair(code: string): Promise<void>;
      openBossReadOnly(): Promise<void>;
      inspectBossReadOnly(): Promise<ReadOnlyDiagnosticSummary>;
      syncBossReadOnly(): Promise<ReadOnlySyncSummary>;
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
