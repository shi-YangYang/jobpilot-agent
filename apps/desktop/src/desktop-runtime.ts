import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import type { PairingResponse } from "./contracts";
import type { DesktopStateController } from "./desktop-state";
import type { ResolvedDesktopRuntime } from "./runtime-manifest";

export interface ProcessResult {
  stdout: string;
}

export interface ProcessRunner {
  run(
    file: string,
    args: readonly string[],
    cwd: string,
    sensitive?: boolean,
  ): Promise<ProcessResult>;
}

export interface RuntimeAuthentication {
  authenticateExisting(): Promise<void>;
  acceptProvisioned(value: PairingResponse): void;
}

export interface DesktopRuntimeOptions {
  runtime: ResolvedDesktopRuntime;
  environmentPath: string;
  deviceId: string;
  state: DesktopStateController;
  authentication: RuntimeAuthentication;
  runner?: ProcessRunner;
  projectOverride?: string;
  allowIsolatedProject?: boolean;
  fetcher?: typeof fetch;
  portAvailable?: (port: number) => Promise<boolean>;
  readinessTimeoutMs?: number;
  recoveryActions?: readonly string[];
}

const safeMessages: Record<string, string> = {
  docker_unavailable:
    "Docker Desktop 未启动或不可用。请启动 Docker Desktop 后重试。",
  compose_unavailable:
    "Docker Compose 不可用。请修复 Docker Desktop 安装后重试。",
  port_in_use: "JobPilot 需要的本机端口已被其他程序占用。请释放端口后重试。",
  core_start_failed:
    "JobPilot 业务核心启动失败。请打开诊断并检查 Docker 状态。",
  backend_not_ready: "JobPilot 后端未能就绪。请检查配置或迁移状态后重试。",
  frontend_not_ready: "JobPilot 界面服务未能就绪。请检查 Docker 状态后重试。",
  desktop_authentication_failed:
    "桌面服务连接失败。请重试；业务数据不会被删除。",
};

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveDockerExecutable(
  platform: NodeJS.Platform = process.platform,
  executableExists: (file: string) => boolean = isExecutable,
): string {
  if (platform !== "darwin") return "docker";
  // Finder does not inherit the user's shell PATH. Prefer Docker Desktop's
  // bundled CLI; its directory also contains the credential helpers.
  const candidates = [
    "/Applications/Docker.app/Contents/Resources/bin/docker",
    path.join(
      os.homedir(),
      "Applications/Docker.app/Contents/Resources/bin/docker",
    ),
    path.join(os.homedir(), ".docker/bin/docker"),
    "/usr/local/bin/docker",
    "/opt/homebrew/bin/docker",
  ];
  return candidates.find(executableExists) ?? "docker";
}

export class SpawnProcessRunner implements ProcessRunner {
  run(
    file: string,
    args: readonly string[],
    cwd: string,
    sensitive = false,
  ): Promise<ProcessResult> {
    const executable = file === "docker" ? resolveDockerExecutable() : file;
    const dockerEnvironment =
      file === "docker" &&
      process.platform === "darwin" &&
      path.isAbsolute(executable)
        ? {
            ...process.env,
            PATH: `${path.dirname(executable)}${path.delimiter}${process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin"}`,
          }
        : undefined;
    return new Promise((resolve, reject) => {
      const child = spawn(executable, [...args], {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        ...(dockerEnvironment ? { env: dockerEnvironment } : {}),
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (stdout.length < 65_536)
          stdout += chunk.slice(0, 65_536 - stdout.length);
      });
      child.stderr.on("data", (chunk: string) => {
        if (stderr.length < 8_192)
          stderr += chunk.slice(0, 8_192 - stderr.length);
      });
      child.once("error", () => {
        reject(new Error("runtime_process_unavailable"));
      });
      child.once("close", (code) => {
        if (code !== 0) {
          stdout = "";
          stderr = "";
          reject(
            new Error(
              sensitive
                ? "runtime_sensitive_process_failed"
                : "runtime_process_failed",
            ),
          );
          return;
        }
        stderr = "";
        resolve({ stdout });
      });
    });
  }
}

export function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => {
      resolve(false);
    });
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

function parsePort(origin: string): number {
  const url = new URL(origin);
  if (url.port) return Number(url.port);
  return 80;
}

function validateProject(options: DesktopRuntimeOptions): string {
  if (!options.projectOverride) return options.runtime.manifest.compose_project;
  if (
    !options.allowIsolatedProject ||
    !/^jobpilot-spec003-(?:impl|acceptance)$/u.test(options.projectOverride)
  ) {
    throw new Error("runtime_project_override_forbidden");
  }
  return options.projectOverride;
}

export class DesktopRuntimeManager {
  private readonly runner: ProcessRunner;
  private readonly fetcher: typeof fetch;
  private readonly portProbe: (port: number) => Promise<boolean>;
  private readonly project: string;
  private readonly timeoutMs: number;
  private currentStart: Promise<void> | null = null;

  constructor(private readonly options: DesktopRuntimeOptions) {
    this.runner = options.runner ?? new SpawnProcessRunner();
    this.fetcher = options.fetcher ?? fetch;
    this.portProbe = options.portAvailable ?? isPortAvailable;
    this.project = validateProject(options);
    this.timeoutMs = options.readinessTimeoutMs ?? 90_000;
  }

  start(): Promise<void> {
    if (!this.currentStart) {
      this.currentStart = this.startOnce().finally(() => {
        this.currentStart = null;
      });
    }
    return this.currentStart;
  }

  retry(): Promise<void> {
    return this.start();
  }

  async stop(): Promise<void> {
    this.options.state.update({
      phase: "stopping_core",
      desktopConnected: false,
      availableActions: [],
      safeMessage: "正在停止 JobPilot 业务核心…",
    });
    await this.compose(["stop"], "core_stop_failed");
    this.options.state.update({
      phase: "exited",
      backendReady: false,
      safeMessage: null,
    });
  }

  private composeArgs(extra: readonly string[]): string[] {
    return [
      "compose",
      "--project-name",
      this.project,
      "--env-file",
      this.options.environmentPath,
      "-f",
      this.options.runtime.composePath,
      ...extra,
    ];
  }

  private async compose(
    extra: readonly string[],
    code: string,
  ): Promise<ProcessResult> {
    try {
      return await this.runner.run(
        "docker",
        this.composeArgs(extra),
        this.options.runtime.runtimeDirectory,
      );
    } catch {
      throw new Error(code);
    }
  }

  private fail(code: string): never {
    const diagnostics = this.options.state.get().developerMode
      ? ["open_diagnostics"]
      : [];
    const configurationRecoveryCodes = new Set([
      "core_start_failed",
      "backend_not_ready",
      "frontend_not_ready",
      "desktop_authentication_failed",
    ]);
    const recoveryActions = [
      ...(configurationRecoveryCodes.has(code)
        ? (this.options.recoveryActions ?? [])
        : []),
      ...diagnostics,
    ];
    this.options.state.update({
      phase: "recoverable_error",
      backendReady: false,
      desktopConnected: false,
      errorCode: code,
      safeMessage:
        safeMessages[code] ?? "JobPilot 启动失败。请重试或打开诊断。",
      availableActions: ["retry", ...new Set(recoveryActions), "quit"],
    });
    throw new Error(code);
  }

  private async canReuseHealthyCore(): Promise<boolean> {
    try {
      const result = await this.compose(["ps", "-q"], "core_identity_unknown");
      const ids = result.stdout.trim().split(/\s+/u).filter(Boolean);
      if (ids.length === 0) return false;
      if (ids.some((id) => !/^[a-f0-9]{12,64}$/u.test(id))) throw new Error("core_identity_unknown");
      const inspected = await this.runner.run(
        "docker",
        ["inspect", ...ids],
        this.options.runtime.runtimeDirectory,
      );
      const containers = JSON.parse(inspected.stdout) as Array<{
        Config: { Image: string; Labels: Record<string, string> };
        Image: string;
        State: { Running: boolean; Health?: { Status: string } };
      }>;
      const expected: Record<string, string> = {
        backend: this.options.runtime.manifest.backend_image,
        frontend: this.options.runtime.manifest.frontend_image,
        db: "postgres:17.8-alpine",
      };
      if (!Array.isArray(containers) || containers.length !== ids.length) throw new Error("core_identity_unknown");
      const seen = new Set<string>();
      for (const container of containers) {
        const service = container.Config.Labels["com.docker.compose.service"];
        if (
          !service ||
          seen.has(service) ||
          !expected[service] ||
          container.Config.Labels["com.docker.compose.project"] !== this.project
        )
          throw new Error("core_identity_unknown");
        seen.add(service);
        if (
          !container.State.Running ||
          container.State.Health?.Status !== "healthy" ||
          container.Config.Image !== expected[service]
        )
          return false;
        const image = await this.runner.run(
          "docker",
          ["image", "inspect", expected[service]!, "--format", "{{.Id}}"],
          this.options.runtime.runtimeDirectory,
        );
        if (image.stdout.trim() !== container.Image) return false;
      }
      if (seen.size !== 3) return false;
      const port = await this.compose(
        ["port", "frontend", "80"],
        "port_in_use",
      );
      return (
        port.stdout.trim() ===
        `127.0.0.1:${String(parsePort(this.options.runtime.manifest.frontend_origin))}`
      );
    } catch {
      throw new Error("core_identity_unknown");
    }
  }

  private async startOnce(): Promise<void> {
    this.options.state.update({
      phase: "checking_docker",
      errorCode: null,
      safeMessage: "正在检查 Docker Desktop…",
      availableActions: ["quit"],
    });
    try {
      await this.runner.run(
        "docker",
        ["version", "--format", "{{.Server.Version}}"],
        this.options.runtime.runtimeDirectory,
      );
    } catch {
      this.fail("docker_unavailable");
    }
    try {
      await this.runner.run(
        "docker",
        ["compose", "version", "--short"],
        this.options.runtime.runtimeDirectory,
      );
    } catch {
      this.fail("compose_unavailable");
    }

    const port = parsePort(this.options.runtime.manifest.frontend_origin);
    if (!(await this.portProbe(port))) {
      try {
        const ownPort = await this.compose(
          ["port", "frontend", "80"],
          "port_in_use",
        );
        if (!ownPort.stdout.includes(`:${String(port)}`))
          this.fail("port_in_use");
      } catch {
        this.fail("port_in_use");
      }
    }

    this.options.state.update({
      phase: "starting_core",
      safeMessage: "正在启动 JobPilot 业务核心…",
    });
    try {
      if (!(await this.canReuseHealthyCore()))
        await this.compose(["up", "-d", "--wait"], "core_start_failed");
    } catch {
      this.fail("core_start_failed");
    }

    this.options.state.update({
      phase: "waiting_backend",
      safeMessage: "正在等待 JobPilot 后端…",
    });
    await this.waitForBackend();
    this.options.state.update({
      backendReady: true,
      phase: "waiting_frontend",
      safeMessage: "正在加载 JobPilot 界面…",
    });
    await this.waitForFrontend();

    this.options.state.update({
      phase: "authenticating",
      safeMessage: "正在连接桌面服务…",
    });
    try {
      await this.options.authentication.authenticateExisting();
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code !== "companion_not_paired" && !code.startsWith("backend_401")) {
        this.fail("desktop_authentication_failed");
      }
      await this.provisionCredential();
      try {
        await this.options.authentication.authenticateExisting();
      } catch {
        this.fail("desktop_authentication_failed");
      }
    }
    this.options.state.update({
      phase: "ready",
      backendReady: true,
      desktopConnected: true,
      errorCode: null,
      safeMessage: null,
      availableActions: [],
    });
  }

  private async provisionCredential(): Promise<void> {
    let output = "";
    try {
      const result = await this.runner.run(
        "docker",
        this.composeArgs([
          "exec",
          "-T",
          "backend",
          "uv",
          "run",
          "python",
          "-m",
          "app.automation.desktop_cli",
          "provision",
          "--device-id",
          this.options.deviceId,
        ]),
        this.options.runtime.runtimeDirectory,
        true,
      );
      output = result.stdout.trim();
      const parsed = JSON.parse(output) as Partial<PairingResponse>;
      if (
        typeof parsed.access_token !== "string" ||
        typeof parsed.refresh_token !== "string" ||
        typeof parsed.expires_in !== "number" ||
        parsed.access_token.length < 32 ||
        parsed.refresh_token.length < 32
      ) {
        throw new Error("desktop_credential_payload_invalid");
      }
      this.options.authentication.acceptProvisioned({
        access_token: parsed.access_token,
        refresh_token: parsed.refresh_token,
        expires_in: parsed.expires_in,
      });
    } catch {
      this.fail("desktop_authentication_failed");
    } finally {
      output = "";
    }
  }

  private async waitForBackend(): Promise<void> {
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      try {
        const result = await this.compose(
          ["ps", "backend", "--format", "json"],
          "backend_not_ready",
        );
        if (
          result.stdout.includes('"Health":"healthy"') ||
          result.stdout.includes('"Health": "healthy"')
        )
          return;
      } catch {
        // Continue the bounded wait while Docker reports a transient state.
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
    }
    this.fail("backend_not_ready");
  }

  private async waitForFrontend(): Promise<void> {
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      try {
        const response = await this.fetcher(
          this.options.runtime.manifest.frontend_origin,
          {
            method: "GET",
            cache: "no-store",
          },
        );
        if (
          response.ok &&
          (response.headers.get("content-type") ?? "").includes("text/html")
        )
          return;
      } catch {
        // Continue the bounded wait while the frontend becomes reachable.
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
    }
    this.fail("frontend_not_ready");
  }
}
