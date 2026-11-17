type DesktopState = import("./desktop-state").DesktopState;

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

function render(state: DesktopState): void {
  message.textContent =
    state.phase === "recoverable_error"
      ? state.safeMessage
      : "正在打开 JobPilot…";
  phase.textContent = "";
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
