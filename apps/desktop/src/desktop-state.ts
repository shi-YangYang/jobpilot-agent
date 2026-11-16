export type DesktopPhase =
  | "initializing"
  | "checking_docker"
  | "starting_core"
  | "waiting_backend"
  | "waiting_frontend"
  | "authenticating"
  | "ready"
  | "recoverable_error"
  | "quiescing"
  | "stopping_core"
  | "exited";

export type BossWindowState =
  "closed" | "hidden" | "visible" | "login_required" | "ready" | "paused";

export interface DesktopState {
  phase: DesktopPhase;
  backendReady: boolean;
  desktopConnected: boolean;
  connectorState: string;
  bossWindowState: BossWindowState;
  emergencyStopped: boolean;
  developerMode: boolean;
  riskConfirmed: boolean;
  errorCode: string | null;
  safeMessage: string | null;
  availableActions: string[];
  updatedAt: string;
}

export type DesktopStateListener = (state: DesktopState) => void;

export class DesktopStateController {
  private state: DesktopState;
  private readonly listeners = new Set<DesktopStateListener>();

  constructor(developerMode: boolean) {
    this.state = {
      phase: "initializing",
      backendReady: false,
      desktopConnected: false,
      connectorState: "disabled",
      bossWindowState: "closed",
      emergencyStopped: false,
      developerMode,
      riskConfirmed: false,
      errorCode: null,
      safeMessage: "正在准备 JobPilot…",
      availableActions: [],
      updatedAt: new Date().toISOString(),
    };
  }

  get(): DesktopState {
    return {
      ...this.state,
      availableActions: [...this.state.availableActions],
    };
  }

  update(patch: Partial<Omit<DesktopState, "updatedAt">>): DesktopState {
    this.state = {
      ...this.state,
      ...patch,
      availableActions: patch.availableActions
        ? [...patch.availableActions]
        : this.state.availableActions,
      updatedAt: new Date().toISOString(),
    };
    const snapshot = this.get();
    for (const listener of this.listeners) listener(snapshot);
    return snapshot;
  }

  subscribe(listener: DesktopStateListener): () => void {
    this.listeners.add(listener);
    listener(this.get());
    return () => this.listeners.delete(listener);
  }
}
