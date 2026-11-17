import { describe, expect, it, vi } from "vitest";

import {
  DesktopWindowStatePresenter,
  isTrustedFrontendDocumentUrl,
  type DesktopProductWindowPort,
} from "../src/desktop-navigation";
import { DesktopStateController } from "../src/desktop-state";

const frontendOrigin = "http://127.0.0.1:8080";

function presenterFixture(initialUrl: string): {
  state: DesktopStateController;
  window: DesktopProductWindowPort;
  loadFrontend: ReturnType<typeof vi.fn>;
  currentUrl: () => string;
  sentStates: number;
} {
  let url = initialUrl;
  let sentStates = 0;
  const loadFrontend = vi.fn((target: string) => {
    url = `${target}/`;
    return Promise.resolve();
  });
  const window: DesktopProductWindowPort = {
    isDestroyed: () => false,
    currentUrl: () => url,
    sendState: () => {
      sentStates += 1;
    },
    loadFrontend,
  };
  const state = new DesktopStateController(false);
  const presenter = new DesktopWindowStatePresenter(
    window,
    frontendOrigin,
    false,
    () => {
      // Failure is asserted separately by the presenter tests.
    },
  );
  state.subscribe((snapshot) => {
    presenter.present(snapshot);
  });
  return {
    state,
    window,
    loadFrontend,
    currentUrl: () => url,
    get sentStates() {
      return sentStates;
    },
  };
}

describe("desktop product navigation identity", () => {
  it.each([
    "http://127.0.0.1:8080",
    "http://127.0.0.1:8080/",
    "http://127.0.0.1:8080/automation/settings",
    "http://127.0.0.1:8080/automation/settings?tab=desktop#boss",
  ])("accepts a root or SPA document at the exact origin: %s", (url) => {
    expect(isTrustedFrontendDocumentUrl(url, frontendOrigin)).toBe(true);
  });

  it.each([
    "https://127.0.0.1:8080/automation/settings",
    "http://localhost:8080/automation/settings",
    "http://127.0.0.1:8081/automation/settings",
    "http://user@127.0.0.1:8080/automation/settings",
    "http://user:secret@127.0.0.1:8080/automation/settings",
    "http://127.0.0.1/automation/settings",
    "data:text/html,synthetic",
    "not-a-url",
  ])("rejects a non-product top-level document: %s", (url) => {
    expect(isTrustedFrontendDocumentUrl(url, frontendOrigin)).toBe(false);
  });

  it("keeps the root document stable across consecutive ready updates", async () => {
    const fixture = presenterFixture("http://127.0.0.1:8080/");
    fixture.state.update({ phase: "ready", desktopConnected: true });
    fixture.state.update({ bossWindowState: "visible" });
    fixture.state.update({ emergencyStopped: true });
    fixture.state.update({ emergencyStopped: false });
    await Promise.resolve();
    expect(fixture.loadFrontend).not.toHaveBeenCalled();
    expect(fixture.currentUrl()).toBe("http://127.0.0.1:8080/");
    expect(fixture.sentStates).toBe(5);
  });

  it("completes an openBoss-style state sequence without reloading an SPA route", async () => {
    const fixture = presenterFixture(
      "http://127.0.0.1:8080/automation/settings",
    );
    fixture.state.update({ phase: "ready", desktopConnected: true });
    const openBossIpc = async (): Promise<void> => {
      fixture.state.update({ bossWindowState: "visible" });
      await Promise.resolve();
      fixture.state.update({
        connectorState: "paused",
        bossWindowState: "paused",
      });
    };
    await expect(openBossIpc()).resolves.toBeUndefined();
    expect(fixture.loadFrontend).not.toHaveBeenCalled();
    expect(fixture.currentUrl()).toBe(
      "http://127.0.0.1:8080/automation/settings",
    );
  });

  it("returns a failed standalone backend to the recoverable bootstrap", async () => {
    const loadFrontend = vi.fn(async () => undefined);
    const state = new DesktopStateController(false);
    const presenter = new DesktopWindowStatePresenter(
      {
        isDestroyed: () => false,
        currentUrl: () => frontendOrigin + "/pipeline",
        sendState: () => undefined,
        loadFrontend,
      },
      frontendOrigin,
      false,
      () => undefined,
      "file:///jobpilot/bootstrap.html",
    );
    presenter.present(
      state.update({ phase: "recoverable_error", errorCode: "backend_exited" }),
    );
    expect(loadFrontend).toHaveBeenCalledWith(
      "file:///jobpilot/bootstrap.html",
    );
  });

  it("navigates bootstrap or untrusted content to the trusted origin only once", async () => {
    let resolveNavigation: (() => void) | undefined;
    let url = "file:///jobpilot/src/bootstrap.html";
    const loadFrontend = vi.fn(
      (target: string) =>
        new Promise<void>((resolve) => {
          resolveNavigation = () => {
            url = `${target}/`;
            resolve();
          };
        }),
    );
    const state = new DesktopStateController(false);
    const presenter = new DesktopWindowStatePresenter(
      {
        isDestroyed: () => false,
        currentUrl: () => url,
        sendState: () => undefined,
        loadFrontend,
      },
      frontendOrigin,
      false,
      () => {
        // Failure is asserted separately by the presenter tests.
      },
    );
    state.subscribe((snapshot) => {
      presenter.present(snapshot);
    });
    state.update({ phase: "ready" });
    state.update({ bossWindowState: "visible" });
    expect(loadFrontend).toHaveBeenCalledTimes(1);
    expect(loadFrontend).toHaveBeenCalledWith(frontendOrigin);
    resolveNavigation?.();
    await Promise.resolve();
    await Promise.resolve();
    state.update({ bossWindowState: "ready" });
    expect(loadFrontend).toHaveBeenCalledTimes(1);
  });
});
