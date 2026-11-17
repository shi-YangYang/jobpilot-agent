/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

interface JobPilotDesktopState {
  phase:
    | 'initializing'
    | 'checking_docker'
    | 'starting_core'
    | 'waiting_backend'
    | 'waiting_frontend'
    | 'authenticating'
    | 'ready'
    | 'recoverable_error'
    | 'quiescing'
    | 'stopping_core'
    | 'exited'
  backendReady: boolean
  desktopConnected: boolean
  connectorState: string
  bossWindowState: 'closed' | 'hidden' | 'visible' | 'login_required' | 'ready' | 'paused'
  emergencyStopped: boolean
  developerMode: boolean
  riskConfirmed: boolean
  errorCode: string | null
  safeMessage: string | null
  availableActions: string[]
  updatedAt: string
}

interface JobPilotDesktopBridge {
  developerMode: boolean
  getState(): Promise<JobPilotDesktopState>
  subscribeState(listener: (state: JobPilotDesktopState) => void): () => void
  retryCore(): Promise<void>
  importLegacyConfig(): Promise<boolean>
  selectAttachment(
    conversationId: string,
  ): Promise<{ id: string; summary: string; fileName: string } | null>
  openBoss(): Promise<void>
  takeOverBoss(): Promise<void>
  clearBossSession(): Promise<void>
  emergencyStop(): Promise<void>
  getAutostart(): Promise<boolean>
  setAutostart(enabled: boolean): Promise<void>
  quit(): Promise<void>
  openReadOnlyDiagnostics?(): Promise<void>
  inspectBossReadOnly?(): Promise<{
    pageHint: string
    pathPattern: string
    reportPath: string
    adapterReady: boolean
    adapterReason: string
    valueReady: boolean
    valueReason: string
    capturedAt: string
  }>
}

interface Window {
  jobpilotDesktop?: JobPilotDesktopBridge
}
