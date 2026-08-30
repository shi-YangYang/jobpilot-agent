import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

describe("formal desktop surface", () => {
  it("keeps pairing, external Web and adaptation controls out of the bootstrap page", () => {
    const html = readFileSync(path.join(root, "src", "bootstrap.html"), "utf8");
    for (const forbidden of [
      "配对",
      "打开 JobPilot Web",
      "只读同步当前页",
      "检查当前 BOSS 页面结构",
      "配对码",
    ]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it("gates diagnostics in both preload and main-process IPC", () => {
    const preload = readFileSync(path.join(root, "src", "preload.ts"), "utf8");
    const main = readFileSync(path.join(root, "src", "main.ts"), "utf8");
    const access = readFileSync(
      path.join(root, "src", "ipc-access.ts"),
      "utf8",
    );
    expect(preload).toContain(
      'process.argv.includes("--jobpilot-developer-mode")',
    );
    expect(main).toContain('process.argv.includes("--developer-mode")');
    expect(main).toContain("assertDeveloperMode()");
    expect(main).toContain("const senderFrame = event.senderFrame");
    expect(main).toContain("if (!senderFrame) return false");
    expect(main).toContain("senderFrame === event.sender.mainFrame");
    expect(access).toContain("identity.senderId !== identity.mainWindowId");
    expect(access).toContain("!identity.isMainFrame");
    expect(preload).not.toContain("access_token");
    expect(preload).not.toContain("refresh_token");
    expect(preload).not.toContain("companion-refresh.bin");
  });

  it("keeps BOSS isolated from the JobPilot preload and session", () => {
    const main = readFileSync(path.join(root, "src", "main.ts"), "utf8");
    const bossWindowBlock = main.slice(
      main.indexOf("function createBossWindow"),
      main.indexOf("function ensureCommandExecutor"),
    );
    expect(bossWindowBlock).toContain("partition: BOSS_PARTITION");
    expect(bossWindowBlock).toContain("sandbox: true");
    expect(bossWindowBlock).toContain("nodeIntegration: false");
    expect(bossWindowBlock).toContain("contextIsolation: true");
    expect(bossWindowBlock).toContain("webSecurity: true");
    expect(bossWindowBlock).toContain("target.username");
    expect(bossWindowBlock).toContain("target.password");
    expect(bossWindowBlock).not.toContain("preload:");
    expect(bossWindowBlock).not.toContain("additionalArguments");
  });

  it("keeps the product window sandboxed and all IPC behind the trusted wrapper", () => {
    const main = readFileSync(path.join(root, "src", "main.ts"), "utf8");
    const productWindowBlock = main.slice(
      main.indexOf("function createControlWindow"),
      main.indexOf("function createBossWindow"),
    );
    expect(productWindowBlock).toContain("preload: resources.preloadScript");
    expect(productWindowBlock).toContain("sandbox: true");
    expect(productWindowBlock).toContain("nodeIntegration: false");
    expect(productWindowBlock).toContain("contextIsolation: true");
    expect(productWindowBlock).toContain("setWindowOpenHandler");
    expect(productWindowBlock).toContain("isTrustedFrontendDocumentUrl");
    expect(main.match(/ipcMain\.handle\(/gu)).toHaveLength(1);
    expect(main).toContain("if (!isTrustedMainSender(event))");
    expect(main).toContain("DesktopWindowStatePresenter");
  });
});
