import { describe, expect, it, vi } from "vitest";

import {
  ElectronApplicationOwner,
  electronApplicationCleanupFailure,
} from "./electron-application-owner";

class FakeElectronApplication {
  readonly listeners = new Set<() => void>();
  closeCalls = 0;
  processCalls = 0;
  closeImplementation: () => Promise<void> = () => {
    this.emitClose();
    return Promise.resolve();
  };

  on(event: "close", listener: () => void): void {
    expect(event).toBe("close");
    this.listeners.add(listener);
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    await this.closeImplementation();
  }

  process(): { exitCode: number | null } {
    this.processCalls += 1;
    return { exitCode: null };
  }

  emitClose(): void {
    for (const listener of this.listeners) listener();
  }
}

describe("ElectronApplicationOwner", () => {
  const closeWait = { timeoutMs: 5_000 };

  it("observes initiation fulfillment, renderer close, then application close", async () => {
    const application = new FakeElectronApplication();
    const owner = new ElectronApplicationOwner(application);
    const events: string[] = [];
    let resolveInitiated: () => void = () => undefined;
    const initiated = new Promise<void>((resolve) => {
      resolveInitiated = resolve;
    });
    application.on("close", () => {
      events.push("application-close");
    });

    const waiting = owner.waitForCloseAfter(() => {
      events.push("trigger-initiation-fulfilled");
      resolveInitiated();
      return Promise.resolve();
    }, closeWait);
    await initiated;
    events.push("renderer-close");
    application.emitClose();
    await waiting;
    await owner.cleanup();
    await owner.cleanup();

    expect(events).toEqual([
      "trigger-initiation-fulfilled",
      "renderer-close",
      "application-close",
    ]);
    expect(owner.lifecycle).toBe("closed");
    expect(application.closeCalls).toBe(0);
    expect(application.processCalls).toBe(0);
  });

  it("accepts application close before trigger fulfillment", async () => {
    const application = new FakeElectronApplication();
    const owner = new ElectronApplicationOwner(application);

    await owner.waitForCloseAfter(() => {
      application.emitClose();
      return Promise.resolve();
    }, closeWait);

    expect(owner.lifecycle).toBe("closed");
    expect(application.closeCalls).toBe(0);
  });

  it("reports a synchronous trigger failure without waiting for close", async () => {
    const application = new FakeElectronApplication();
    const owner = new ElectronApplicationOwner(application);
    const triggerError = new Error("trigger failed");

    await expect(
      owner.waitForCloseAfter(() => {
        throw triggerError;
      }, closeWait),
    ).rejects.toBe(triggerError);
    expect(application.closeCalls).toBe(0);
    await owner.cleanup();

    expect(owner.lifecycle).toBe("closed");
    expect(application.closeCalls).toBe(1);
  });

  it("keeps a trigger failure primary when application close arrives first", async () => {
    const application = new FakeElectronApplication();
    const owner = new ElectronApplicationOwner(application);
    const triggerError = new Error("trigger failed after close");

    await expect(
      owner.waitForCloseAfter(() => {
        application.emitClose();
        throw triggerError;
      }, closeWait),
    ).rejects.toBe(triggerError);

    expect(owner.lifecycle).toBe("closed");
    expect(application.closeCalls).toBe(0);
  });

  it("times out when a fulfilled trigger does not close the application", async () => {
    vi.useFakeTimers();
    try {
      const application = new FakeElectronApplication();
      const owner = new ElectronApplicationOwner(application);
      const waiting = owner.waitForCloseAfter(() => Promise.resolve(), {
        timeoutMs: 5_000,
      });
      const assertion = expect(waiting).rejects.toThrow(
        "electron_application_close_timeout_after_5000ms",
      );

      await vi.advanceTimersByTimeAsync(5_000);
      await assertion;
      expect(owner.lifecycle).toBe("closing");
      expect(application.closeCalls).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a live application exactly once and waits for close", async () => {
    const application = new FakeElectronApplication();
    let releaseClose: () => void = () => undefined;
    const closeReleased = new Promise<void>((resolve) => {
      releaseClose = resolve;
    });
    application.closeImplementation = async () => {
      await closeReleased;
      application.emitClose();
    };
    const owner = new ElectronApplicationOwner(application);

    let settled = false;
    const firstCleanup = owner.cleanup().then(() => {
      settled = true;
    });
    const secondCleanup = owner.cleanup();
    await Promise.resolve();

    expect(application.closeCalls).toBe(1);
    expect(settled).toBe(false);
    releaseClose();
    await Promise.all([firstCleanup, secondCleanup]);
    await owner.cleanup();

    expect(owner.lifecycle).toBe("closed");
    expect(application.closeCalls).toBe(1);
    expect(application.processCalls).toBe(0);
  });

  it("keeps the scenario error primary when cleanup also fails", async () => {
    const application = new FakeElectronApplication();
    const cleanupError = new Error("cleanup failed");
    application.closeImplementation = () => Promise.reject(cleanupError);
    const owner = new ElectronApplicationOwner(application);
    const scenarioError = new Error("scenario failed") as Error & {
      [electronApplicationCleanupFailure]?: unknown;
    };

    await expect(owner.run(() => Promise.reject(scenarioError))).rejects.toBe(
      scenarioError,
    );

    expect(scenarioError[electronApplicationCleanupFailure]).toBe(cleanupError);
    expect(application.closeCalls).toBe(1);
    expect(application.processCalls).toBe(0);
  });

  it("reports a live cleanup failure and never retries the same close", async () => {
    const application = new FakeElectronApplication();
    const cleanupError = new Error("cleanup failed");
    application.closeImplementation = () => Promise.reject(cleanupError);
    const owner = new ElectronApplicationOwner(application);

    await expect(owner.run(() => Promise.resolve("complete"))).rejects.toBe(
      cleanupError,
    );
    await expect(owner.cleanup()).rejects.toBe(cleanupError);

    expect(application.closeCalls).toBe(1);
    expect(application.processCalls).toBe(0);
  });
});
