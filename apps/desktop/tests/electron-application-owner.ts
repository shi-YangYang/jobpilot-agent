export interface CloseableElectronApplication {
  on(event: "close", listener: () => void): unknown;
  close(): Promise<void>;
}

export type ElectronApplicationLifecycle = "open" | "closing" | "closed";

export interface ElectronApplicationCloseWaitOptions {
  timeoutMs: number;
}

export const electronApplicationCleanupFailure = Symbol(
  "electronApplicationCleanupFailure",
);

function attachCleanupFailure(
  operationError: unknown,
  cleanupError: unknown,
): void {
  if (
    (typeof operationError !== "object" || operationError === null) &&
    typeof operationError !== "function"
  ) {
    return;
  }

  try {
    Reflect.defineProperty(operationError, electronApplicationCleanupFailure, {
      configurable: true,
      enumerable: false,
      value: cleanupError,
    });
  } catch {
    // A frozen or hostile error object must still remain the primary failure.
  }
}

export class ElectronApplicationOwner<
  TApplication extends CloseableElectronApplication,
> {
  private lifecycleState: ElectronApplicationLifecycle = "open";
  private readonly closed: Promise<void>;
  private resolveClosed: () => void = () => undefined;
  private cleanupAttempt: Promise<void> | undefined;

  constructor(readonly application: TApplication) {
    this.closed = new Promise<void>((resolve) => {
      this.resolveClosed = resolve;
    });
    application.on("close", () => {
      this.markClosed();
    });
  }

  get lifecycle(): ElectronApplicationLifecycle {
    return this.lifecycleState;
  }

  async waitForCloseAfter(
    trigger: () => Promise<unknown>,
    options: ElectronApplicationCloseWaitOptions,
  ): Promise<void> {
    if (this.lifecycleState === "closed") return;
    if (this.lifecycleState === "closing") {
      throw new Error("electron_application_close_already_requested");
    }
    if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0) {
      throw new Error("electron_application_close_timeout_invalid");
    }

    this.lifecycleState = "closing";
    await trigger();
    await this.waitForObservedClose(options.timeoutMs);
  }

  async cleanup(): Promise<void> {
    if (this.lifecycleState === "closed") return;
    if (!this.cleanupAttempt) {
      this.lifecycleState = "closing";
      this.cleanupAttempt = (async () => {
        await this.application.close();
        await this.closed;
      })();
    }
    await this.cleanupAttempt;
  }

  async run<TResult>(operation: () => Promise<TResult>): Promise<TResult> {
    const outcome = await Promise.resolve()
      .then(operation)
      .then(
        (value) => ({ kind: "fulfilled", value }) as const,
        (error: unknown) => ({ kind: "rejected", error }) as const,
      );

    if (outcome.kind === "rejected") {
      try {
        await this.cleanup();
      } catch (cleanupError) {
        attachCleanupFailure(outcome.error, cleanupError);
      }
      throw outcome.error;
    }

    await this.cleanup();
    return outcome.value;
  }

  private markClosed(): void {
    if (this.lifecycleState === "closed") return;
    this.lifecycleState = "closed";
    this.resolveClosed();
  }

  private async waitForObservedClose(timeoutMs: number): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        reject(
          new Error(
            `electron_application_close_timeout_after_${String(timeoutMs)}ms`,
          ),
        );
      }, timeoutMs);
    });

    try {
      await Promise.race([this.closed, timedOut]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
}
