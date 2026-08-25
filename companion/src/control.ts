function requireStatusElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>("#status");
  if (!element) throw new Error("control_status_missing");
  return element;
}

function requirePairingInput(): HTMLInputElement {
  const element = document.querySelector<HTMLInputElement>("#pairing-code");
  if (!element) throw new Error("control_pairing_input_missing");
  return element;
}

const statusText = requireStatusElement();
const pairingInput = requirePairingInput();
const diagnosticResult =
  document.querySelector<HTMLElement>("#diagnostic-result");
const inspectBossReadOnlyButton = document.querySelector<HTMLButtonElement>(
  "#inspect-boss-readonly",
);
const syncBossReadOnlyButton = document.querySelector<HTMLButtonElement>(
  "#sync-boss-readonly",
);

type ControlFailureCode =
  | "status"
  | "pair"
  | "open_boss_readonly"
  | "inspect_boss_readonly"
  | "sync_boss_readonly"
  | "open_boss"
  | "take_over"
  | "clear_session"
  | "emergency_stop"
  | "open_web"
  | "autostart"
  | "renderer";

function renderControlFailure(code: ControlFailureCode): void {
  statusText.textContent = `控制平面不可用（${code}）`;
}

function readOnlySyncFailureMessage(error: unknown): string {
  const raw =
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
      ? error.message
      : "";
  if (raw.includes("detail_api_access_missing"))
    return "详情正文无法唯一识别，且当前岗位缺少搜索页只读索引；请返回搜索页同步后再打开该详情。";
  if (raw.includes("conversation_mapping_required"))
    return "聊天页缺少岗位映射；请先同步搜索页和对应岗位详情。";
  if (raw.includes("conversation_position_identity_mismatch"))
    return "当前聊天与刚同步的岗位不一致，已停止同步。";
  if (raw.includes("conversation_detail_identity_mismatch"))
    return "详情页聊天弹窗与刚同步的岗位不一致，已停止同步。";
  if (raw.includes("page_blocked"))
    return "BOSS 页面处于登录、验证或风控状态，已停止同步。";
  if (raw.includes("unexpected_renderer_error"))
    return "页面读取脚本遇到未识别异常，已停止同步；请查看 PowerShell 中的安全错误代码。";
  return "只读同步失败；请确认当前页面已加载完成，并按搜索页 → 对应岗位详情 → 对应聊天页的顺序同步。";
}

async function refresh(): Promise<void> {
  try {
    const status = await window.jobpilot.status();
    const connector = status.readOnlyMode
      ? "只读诊断"
      : `Connector: ${status.connectorState}`;
    statusText.textContent = `Backend: ${status.backendState} · ${connector} · ${status.stopped ? "已停止" : "受控运行"} · ${status.paired ? "已配对" : "未配对"}`;
  } catch {
    renderControlFailure("status");
  }
}

async function runControlAction(
  code: ControlFailureCode,
  action: () => Promise<unknown>,
  refreshAfter = true,
): Promise<void> {
  try {
    await action();
    if (refreshAfter) await refresh();
  } catch {
    renderControlFailure(code);
  }
}

document.querySelector("#pair")?.addEventListener("click", async () => {
  await runControlAction("pair", async () => {
    await window.jobpilot.pair(pairingInput.value);
    pairingInput.value = "";
  });
});
document
  .querySelector("#open-boss-readonly")
  ?.addEventListener("click", async () => {
    await runControlAction("open_boss_readonly", () =>
      window.jobpilot.openBossReadOnly(),
    );
  });
inspectBossReadOnlyButton?.addEventListener("click", async () => {
  inspectBossReadOnlyButton.disabled = true;
  if (syncBossReadOnlyButton) syncBossReadOnlyButton.disabled = true;
  inspectBossReadOnlyButton.textContent = "检查中…";
  if (diagnosticResult)
    diagnosticResult.textContent = "正在检查当前 BOSS 页面…";
  try {
    const result = await window.jobpilot.inspectBossReadOnly();
    if (diagnosticResult) {
      const completedAt = new Date(result.capturedAt).toLocaleString("zh-CN", {
        hour12: false,
      });
      diagnosticResult.textContent = `页面：${result.pageHint} · 路径：${result.pathPattern}\n结构适配：${result.adapterReady ? "通过" : `未通过（${result.adapterReason}）`}\n值解析：${result.valueReady ? "通过" : `未通过（${result.valueReason}）`}\n检查完成：${completedAt}\n报告：${result.reportPath}`;
    }
  } catch {
    renderControlFailure("inspect_boss_readonly");
    if (diagnosticResult)
      diagnosticResult.textContent = "检查失败，请查看控制平面状态。";
  } finally {
    inspectBossReadOnlyButton.disabled = false;
    if (syncBossReadOnlyButton) syncBossReadOnlyButton.disabled = false;
    inspectBossReadOnlyButton.textContent = "检查当前 BOSS 页面";
  }
});
syncBossReadOnlyButton?.addEventListener("click", async () => {
  syncBossReadOnlyButton.disabled = true;
  if (inspectBossReadOnlyButton) inspectBossReadOnlyButton.disabled = true;
  syncBossReadOnlyButton.textContent = "同步中…";
  if (diagnosticResult)
    diagnosticResult.textContent = "正在只读同步当前 BOSS 页面…";
  try {
    const result = await window.jobpilot.syncBossReadOnly();
    if (diagnosticResult) {
      if (result.pageHint === "search") {
        diagnosticResult.textContent = `搜索页读取完成：${String(result.recordsRead)} 个岗位；未写入数据库。\n请从当前搜索页打开一个岗位详情，再点击“只读同步当前页”。`;
      } else if (result.pageHint === "detail") {
        diagnosticResult.textContent =
          "详情页已安全同步 1 个岗位。\n请点击“立即沟通”打开当前详情内的聊天弹窗，再点击“只读同步当前页”；也可进入能显示同一岗位标题的消息页。";
      } else {
        diagnosticResult.textContent = `聊天页读取完成：${String(result.recordsRead)} 条消息；本次新增同步 ${String(result.recordsSynced)} 条。`;
      }
    }
  } catch (error) {
    renderControlFailure("sync_boss_readonly");
    if (diagnosticResult)
      diagnosticResult.textContent = readOnlySyncFailureMessage(error);
  } finally {
    syncBossReadOnlyButton.disabled = false;
    if (inspectBossReadOnlyButton) inspectBossReadOnlyButton.disabled = false;
    syncBossReadOnlyButton.textContent = "只读同步当前页";
  }
});
document.querySelector("#open-boss")?.addEventListener("click", async () => {
  await runControlAction("open_boss", () => window.jobpilot.openBoss());
});
document.querySelector("#take-over")?.addEventListener("click", async () => {
  await runControlAction("take_over", () => window.jobpilot.takeOver());
});
document
  .querySelector("#clear-session")
  ?.addEventListener("click", async () => {
    await runControlAction("clear_session", () =>
      window.jobpilot.clearSession(),
    );
  });
document
  .querySelector("#emergency-stop")
  ?.addEventListener("click", async () => {
    await runControlAction("emergency_stop", () =>
      window.jobpilot.emergencyStop(),
    );
  });
document.querySelector("#open-web")?.addEventListener("click", () => {
  void runControlAction("open_web", () => window.jobpilot.openWeb(), false);
});
document
  .querySelector<HTMLInputElement>("#autostart")
  ?.addEventListener("change", (event) => {
    const target = event.currentTarget as HTMLInputElement;
    void runControlAction(
      "autostart",
      () => window.jobpilot.setAutostart(target.checked),
      false,
    );
  });

window.addEventListener("error", () => {
  renderControlFailure("renderer");
});
window.addEventListener("unhandledrejection", () => {
  renderControlFailure("renderer");
});
statusText.textContent = "正在初始化控制平面…";
void refresh();
setInterval(() => void refresh(), 5000);
