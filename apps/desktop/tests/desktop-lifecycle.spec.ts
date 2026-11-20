import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ConnectorPageScheduler } from "../src/connector-runtime";

describe("desktop lifecycle", () => {
  it("waits for an in-flight connector operation before becoming idle", async () => {
    const scheduler = new ConnectorPageScheduler();
    let release: (() => void) | undefined;
    const operation = scheduler.tryRun(
      () =>
        new Promise<string>((resolve) => {
          release = () => {
            resolve("terminal");
          };
        }),
    );
    let idle = false;
    const waiting = scheduler.waitForIdle().then(() => {
      idle = true;
    });
    await Promise.resolve();
    expect(idle).toBe(false);
    release?.();
    await operation;
    await waiting;
    expect(idle).toBe(true);
  });

  it("quiesces new work before stopping the connector, revoking auth and stopping Compose", () => {
    const source = readFileSync(
      path.resolve(__dirname, "..", "src", "main.ts"),
      "utf8",
    );
    const safeQuit = source.slice(
      source.indexOf("async function runSafeQuit"),
      source.indexOf("function createTray"),
    );
    const stopClaiming = safeQuit.indexOf("stopConnectorPolling();");
    const polling = source.slice(
      source.indexOf("function stopConnectorPolling()"),
      source.indexOf("function bindSearchWindow()"),
    );
    expect(polling).toContain("stopped = true");
    expect(polling).toContain("connectorPageScheduler.cancelPending()");
    const waitForIdle = safeQuit.indexOf(
      "connectorPageScheduler.waitForIdle()",
    );
    const stopConnector = safeQuit.indexOf("connector?.stop()", waitForIdle);
    const revoke = safeQuit.indexOf("client.revoke()", stopConnector);
    const stopCore = safeQuit.indexOf("runtimeManager?.stop()", revoke);

    expect(stopClaiming).toBeGreaterThanOrEqual(0);
    expect(waitForIdle).toBeGreaterThan(stopClaiming);
    expect(stopConnector).toBeGreaterThan(waitForIdle);
    expect(revoke).toBeGreaterThan(stopConnector);
    expect(stopCore).toBeGreaterThan(revoke);
    expect(safeQuit).not.toContain("clearSession");
    expect(safeQuit).not.toMatch(/\bdown\b|\s-v\b/iu);
  });

  it("removes the native application menu before creating desktop windows", () => {
    const source = readFileSync(
      path.resolve(__dirname, "..", "src", "main.ts"),
      "utf8",
    );
    const removeApplicationMenu = source.indexOf(
      "Menu.setApplicationMenu(null)",
    );
    const createProductWindow = source.indexOf(
      "controlWindow = createControlWindow()",
    );

    expect(removeApplicationMenu).toBeGreaterThanOrEqual(0);
    expect(createProductWindow).toBeGreaterThan(removeApplicationMenu);
  });
});
