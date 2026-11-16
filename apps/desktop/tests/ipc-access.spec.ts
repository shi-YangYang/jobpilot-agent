import { describe, expect, it } from "vitest";

import {
  isTrustedDesktopSender,
  type DesktopSenderIdentity,
} from "../src/ipc-access";

const trusted: DesktopSenderIdentity = {
  senderId: 7,
  mainWindowId: 7,
  isMainFrame: true,
  senderUrl: "http://127.0.0.1:8080/automation/settings",
  bootstrapUrl: "file:///jobpilot/src/bootstrap.html",
  legacyControlUrl: "file:///jobpilot/src/control.html",
  frontendOrigin: "http://127.0.0.1:8080",
  legacyControlAllowed: false,
};

describe("desktop IPC sender boundary", () => {
  it("accepts only the exact main WebContents and product origin", () => {
    expect(isTrustedDesktopSender(trusted)).toBe(true);
    expect(
      isTrustedDesktopSender({
        ...trusted,
        senderUrl: "http://127.0.0.1:8080/",
      }),
    ).toBe(true);
    expect(isTrustedDesktopSender({ ...trusted, senderId: 8 })).toBe(false);
    expect(isTrustedDesktopSender({ ...trusted, isMainFrame: false })).toBe(
      false,
    );
    expect(
      isTrustedDesktopSender({
        ...trusted,
        senderUrl: "http://127.0.0.1:8080.evil.invalid/automation/settings",
      }),
    ).toBe(false);
  });

  it("allows the local bootstrap but rejects the legacy control page in formal mode", () => {
    expect(
      isTrustedDesktopSender({ ...trusted, senderUrl: trusted.bootstrapUrl }),
    ).toBe(true);
    expect(
      isTrustedDesktopSender({
        ...trusted,
        senderUrl: trusted.legacyControlUrl,
      }),
    ).toBe(false);
    expect(
      isTrustedDesktopSender({
        ...trusted,
        senderUrl: trusted.legacyControlUrl,
        legacyControlAllowed: true,
      }),
    ).toBe(true);
  });

  it.each([
    "https://127.0.0.1:8080/automation/settings",
    "http://localhost:8080/automation/settings",
    "http://user@127.0.0.1:8080/automation/settings",
    "http://127.0.0.1:8081/automation/settings",
    "data:text/html,synthetic",
    "file:///jobpilot/src/control.html#synthetic",
    "blob:https://attacker.invalid/synthetic",
    "not-a-url",
  ])("rejects an adversarial top-level sender URL: %s", (senderUrl) => {
    expect(isTrustedDesktopSender({ ...trusted, senderUrl })).toBe(false);
  });

  it("rejects a same-origin subframe even when every other field is trusted", () => {
    expect(
      isTrustedDesktopSender({
        ...trusted,
        isMainFrame: false,
        senderUrl: "http://127.0.0.1:8080/embedded",
      }),
    ).toBe(false);
  });

  it("fails closed when the configured frontend identity has no explicit port", () => {
    expect(
      isTrustedDesktopSender({
        ...trusted,
        senderUrl: "http://127.0.0.1/automation/settings",
        frontendOrigin: "http://127.0.0.1",
      }),
    ).toBe(false);
  });
});
