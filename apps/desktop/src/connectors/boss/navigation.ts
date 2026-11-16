export function isAllowedSameOriginRedirectAbort(
  error: unknown,
  currentUrl: string,
  allowedOrigin: string,
): boolean {
  if (!(error instanceof Error) || !error.message.includes("ERR_ABORTED")) {
    return false;
  }
  try {
    const current = new URL(currentUrl);
    return (
      current.origin === allowedOrigin &&
      current.username === "" &&
      current.password === ""
    );
  } catch {
    return false;
  }
}

export function shouldLoadBossRuntimeOrigin(
  currentUrl: string,
  allowedOrigin: string,
): boolean {
  try {
    const current = new URL(currentUrl);
    return current.origin !== allowedOrigin;
  } catch {
    return true;
  }
}

export interface BoundedNavigationPort {
  loadURL(url: string): Promise<void>;
  stop(): void;
}

export async function loadUrlWithTimeout(
  port: BoundedNavigationPort,
  url: string,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        port.stop();
      } catch {
        // A renderer may disappear while a navigation is pending. The caller
        // still needs the bounded timeout rejection instead of a hung IPC.
      }
      reject(new Error("boss_runtime_load_timeout"));
    }, timeoutMs);
  });
  try {
    await Promise.race([port.loadURL(url), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function loadUrlUntilReady(
  port: BoundedNavigationPort,
  url: string,
  isReady: () => Promise<boolean>,
  timeoutMs: number,
  pollIntervalMs = 100,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const timeoutTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearTimeout(pollTimer);
      try {
        port.stop();
      } catch {
        // The renderer may already be gone. The bounded error still wins.
      }
      reject(new Error("boss_runtime_load_timeout"));
    }, timeoutMs);
    const finish = (error?: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (pollTimer) clearTimeout(pollTimer);
      if (error)
        reject(
          error instanceof Error
            ? error
            : new Error("boss_runtime_load_failed"),
        );
      else resolve();
    };
    const checkReady = (): void => {
      void isReady().then(
        (ready) => {
          if (ready) finish();
          else if (!settled) pollTimer = setTimeout(checkReady, pollIntervalMs);
        },
        () => {
          if (!settled) pollTimer = setTimeout(checkReady, pollIntervalMs);
        },
      );
    };
    checkReady();
    void port.loadURL(url).then(
      () => {
        finish();
      },
      (error: unknown) => {
        finish(error);
      },
    );
  });
}
