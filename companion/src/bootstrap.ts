import type { DesktopState } from "./desktop-state";

function requireElement<T extends Element>(
  selector: string,
  constructor: { new (): T },
): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error("bootstrap_resource_missing");
  if (!(element instanceof constructor))
    throw new Error("bootstrap_resource_type_invalid");
  return element;
}

const message = requireElement("#message", HTMLElement);
const phase = requireElement("#phase", HTMLElement);
const retry = requireElement("#retry", HTMLButtonElement);
const importConfig = requireElement("#import-config", HTMLButtonElement);
const diagnostics = requireElement("#diagnostics", HTMLButtonElement);
const quit = requireElement("#quit", HTMLButtonElement);
const developer = requireElement("#developer", HTMLElement);

const phaseLabels: Record<DesktopState["phase"], string> = {
  initializing: "初始化",
  checking_docker: "检查 Docker",
  starting_core: "启动业务核心",
  waiting_backend: "等待后端",
  waiting_frontend: "等待界面",
  authenticating: "连接桌面服务",
  ready: "已就绪",
  recoverable_error: "需要处理",
  quiescing: "正在安全收口",
  stopping_core: "正在停止",
  exited: "已退出",
};

function render(state: DesktopState): void {
  message.textContent = state.safeMessage ?? "JobPilot 已准备就绪。";
  phase.textContent = phaseLabels[state.phase];
  retry.hidden = !state.availableActions.includes("retry");
  importConfig.hidden = !state.availableActions.includes(
    "import_legacy_config",
  );
  diagnostics.hidden = !state.availableActions.includes("open_diagnostics");
  developer.style.display = state.developerMode ? "block" : "none";
}

retry.addEventListener("click", () => void window.jobpilotDesktop.retryCore());
importConfig.addEventListener("click", () => {
  void window.jobpilotDesktop.importLegacyConfig();
});
diagnostics.addEventListener("click", () => {
  void window.jobpilotDesktop.openReadOnlyDiagnostics?.();
});
quit.addEventListener("click", () => void window.jobpilotDesktop.quit());

void window.jobpilotDesktop.getState().then(render);
window.jobpilotDesktop.subscribeState(render);
