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

const startup = requireElement("#startup", HTMLElement);
const message = requireElement("#message", HTMLElement);
const retry = requireElement("#retry", HTMLButtonElement);
const importConfig = requireElement("#import-config", HTMLButtonElement);
const diagnostics = requireElement("#diagnostics", HTMLButtonElement);
const quit = requireElement("#quit", HTMLButtonElement);
const developer = requireElement("#developer", HTMLElement);

function render(state: DesktopState): void {
  const hasError = state.phase === "recoverable_error";
  startup.classList.toggle("has-error", hasError);
  const statusText = hasError
    ? state.safeMessage || "请退出后重新打开 JobPilot。"
    : "正在打开 JobPilot…";
  if (message.textContent !== statusText) message.textContent = statusText;
  retry.hidden = !state.availableActions.includes("retry");
  importConfig.hidden = !state.availableActions.includes(
    "import_legacy_config",
  );
  diagnostics.hidden = !state.availableActions.includes("open_diagnostics");
  developer.hidden = !state.developerMode;
}

retry.addEventListener("click", () => void window.jobpilotDesktop.retryCore());
importConfig.addEventListener("click", () => {
  void window.jobpilotDesktop.importLegacyConfig();
});
diagnostics.addEventListener("click", () => {
  void window.jobpilotDesktop.openReadOnlyDiagnostics?.();
});
quit.addEventListener("click", () => void window.jobpilotDesktop.quit());

let receivedStateEvent = false;
window.jobpilotDesktop.subscribeState((state) => {
  receivedStateEvent = true;
  render(state);
});
void window.jobpilotDesktop.getState().then((initialState) => {
  if (!receivedStateEvent) render(initialState);
});
