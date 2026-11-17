import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { isPortAvailable, type DesktopRuntimeOptions } from "./desktop-runtime";

export class StandaloneRuntimeManager {
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private stopping = false;
  constructor(private readonly options: DesktopRuntimeOptions) {}

  start(): Promise<void> {
    this.starting ??= this.startOnce().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }
  retry(): Promise<void> {
    return this.start();
  }

  private fail(code: string): never {
    const messages: Record<string, string> = {
      legacy_migration_required:
        "检测到旧版数据。请先完成数据迁移，再打开 JobPilot；原数据保持不变。",
      port_in_use: "本机端口被占用，请退出占用程序后重试。",
      backend_exited: "本地服务意外退出，请重试。已保存的数据不会被删除。",
      backend_not_ready: "本地服务未能启动，请检查运行配置或恢复备份后重试。",
    };
    this.options.state.update({
      phase: "recoverable_error",
      backendReady: false,
      desktopConnected: false,
      errorCode: code,
      safeMessage: messages[code] ?? messages.backend_not_ready!,
      availableActions: ["retry", "quit"],
    });
    throw new Error(code);
  }

  private async startOnce(): Promise<void> {
    if (this.child) await this.stopChild();
    this.stopping = false;
    const origin = this.options.runtime.manifest.frontend_origin;
    const dataDirectory = path.dirname(this.options.environmentPath);
    if (
      existsSync(this.options.environmentPath) &&
      !existsSync(path.join(dataDirectory, "standalone.json"))
    )
      this.fail("legacy_migration_required");
    if (!(await isPortAvailable(Number(new URL(origin).port))))
      this.fail("port_in_use");
    const executable = path.join(
      this.options.runtime.runtimeDirectory,
      "backend",
      process.platform === "win32"
        ? "jobpilot-backend.exe"
        : "jobpilot-backend",
    );
    this.options.state.update({
      phase: "starting_core",
      errorCode: null,
      safeMessage: "正在启动 JobPilot…",
      availableActions: ["quit"],
    });
    const management = randomBytes(32).toString("hex");
    const child = spawn(executable, [], {
      shell: false,
      windowsHide: true,
      cwd: this.options.runtime.runtimeDirectory,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH:
          process.platform === "win32"
            ? (process.env.SystemRoot ?? "C:\\Windows")
            : "/usr/bin:/bin",
        HOME: process.env.HOME,
        SystemRoot: process.env.SystemRoot,
        LANG: "en_US.UTF-8",
      },
    });
    this.child = child;
    let exited = false;
    child.once("error", () => {
      exited = true;
    });
    child.once("exit", () => {
      exited = true;
      if (this.child === child) this.child = null;
      if (!this.stopping) {
        try {
          this.fail("backend_exited");
        } catch {
          /* state shown */
        }
      }
    });
    // Consume but never forward backend output: provisioning uses this private pipe.
    child.stderr.on("data", () => undefined);
    let output = "";
    const credential = new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (data: Buffer) => {
        output += data.toString("utf8");
        if (output.length > 16384) {
          reject(new Error("backend_output_invalid"));
          return;
        }
        const newline = output.indexOf("\n");
        if (newline < 0) return;
        try {
          const value = JSON.parse(output.slice(0, newline)) as {
            access_token: string;
            refresh_token: string;
            expires_in: number;
          };
          output = "";
          if (
            typeof value.access_token !== "string" ||
            typeof value.refresh_token !== "string" ||
            !Number.isFinite(value.expires_in)
          )
            throw new Error("credential_invalid");
          this.options.authentication.acceptProvisioned(value);
          resolve();
        } catch {
          reject(new Error("backend_output_invalid"));
        }
      });
      child.once("exit", () => reject(new Error("backend_exited")));
      child.once("error", () => reject(new Error("backend_exited")));
    });
    // Keep rejection observed while readiness is pending.
    void credential.catch(() => undefined);
    child.stdin.write(
      JSON.stringify({
        data_dir: dataDirectory,
        origin,
        management,
        device_id: this.options.deviceId,
      }) + "\n",
    );
    const deadline = Date.now() + (this.options.readinessTimeoutMs ?? 45000);
    try {
      while (Date.now() < deadline && !exited) {
        try {
          const challenge = randomBytes(32).toString("hex");
          const requestProof = createHmac("sha256", management)
            .update("request:" + challenge)
            .digest("hex");
          const expectedProof = createHmac("sha256", management)
            .update("response:" + challenge)
            .digest("hex");
          const response = await fetch(origin + "/__desktop/identity", {
            headers: {
              "X-JobPilot-Challenge": challenge,
              "X-JobPilot-Proof": requestProof,
            },
            signal: AbortSignal.timeout(1500),
          });
          const state = (await response.json()) as {
            proof?: string;
            ready?: boolean;
          };
          if (response.ok && state.proof === expectedProof && state.ready) {
            await credential;
            await this.options.authentication.authenticateExisting();
            this.options.state.update({
              phase: "ready",
              backendReady: true,
              desktopConnected: true,
              errorCode: null,
              safeMessage: null,
              availableActions: [],
            });
            return;
          }
        } catch {
          /* bounded readiness; never connect to an unrelated service */
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("backend_not_ready");
    } catch {
      await this.stopChild();
      this.fail("backend_not_ready");
    }
  }

  private async stopChild(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
      }, 10000);
      const force = setTimeout(() => {
        child.kill("SIGKILL");
      }, 15000);
      child.once("exit", () => {
        clearTimeout(timer);
        clearTimeout(force);
        resolve();
      });
      child.stdin.end();
    });
  }
  async stop(): Promise<void> {
    this.options.state.update({
      phase: "stopping_core",
      desktopConnected: false,
      availableActions: [],
      safeMessage: "正在保存并退出…",
    });
    await this.stopChild();
    this.options.state.update({
      phase: "exited",
      backendReady: false,
      safeMessage: null,
    });
  }
}
