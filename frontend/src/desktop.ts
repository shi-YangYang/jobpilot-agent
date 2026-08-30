import { readonly, ref } from 'vue'

const desktopAvailable = Boolean(window.jobpilotDesktop)
const state = ref<JobPilotDesktopState | null>(null)
let initialized = false

export function initializeDesktopBridge(): void {
  if (initialized || !window.jobpilotDesktop) return
  initialized = true
  void window.jobpilotDesktop.getState().then((value) => {
    state.value = value
  })
  window.jobpilotDesktop.subscribeState((value) => {
    state.value = value
  })
}

export function useDesktop() {
  initializeDesktopBridge()
  return {
    available: desktopAvailable,
    state: readonly(state),
    retry: () => window.jobpilotDesktop?.retryCore(),
    openBoss: () => window.jobpilotDesktop?.openBoss(),
    takeOverBoss: () => window.jobpilotDesktop?.takeOverBoss(),
    clearBossSession: () => window.jobpilotDesktop?.clearBossSession(),
    emergencyStop: () => window.jobpilotDesktop?.emergencyStop(),
    getAutostart: () => window.jobpilotDesktop?.getAutostart(),
    setAutostart: (enabled: boolean) => window.jobpilotDesktop?.setAutostart(enabled),
  }
}
