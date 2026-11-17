import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  DesktopRuntimeManager,
  SpawnProcessRunner,
  resolveDockerExecutable,
  type ProcessResult,
  type ProcessRunner,
} from "../src/desktop-runtime";
import { DesktopStateController } from "../src/desktop-state";
import type { ResolvedDesktopRuntime } from "../src/runtime-manifest";

function runtime(): ResolvedDesktopRuntime {
  const root = path.resolve("C:/synthetic-jobpilot-runtime");
  return {
    runtimeDirectory: root,
    composePath: path.join(root, "compose.desktop.yaml"),
    environmentTemplatePath: path.join(root, ".env.desktop.example"),
    manifest: {
      schema_version: 1,
      app_version: "0.3.0",
      compose_project: "jobpilot",
      compose_file: "compose.desktop.yaml",
      environment_template: ".env.desktop.example",
      frontend_origin: "http://127.0.0.1:8080",
      required_services: ["db", "backend", "frontend"],
      backend_image: "jobpilot-backend:0.3.0",
      frontend_image: "jobpilot-frontend:0.3.0",
      image_tag: "0.3.0",
    },
  };
}

describe("DesktopRuntimeManager", () => {
  it("resolves Docker Desktop without a shell PATH only on macOS", () => {
    const docker = "/Applications/Docker.app/Contents/Resources/bin/docker";
    expect(resolveDockerExecutable("darwin", (file) => file === docker)).toBe(
      docker,
    );
    expect(resolveDockerExecutable("darwin", () => false)).toBe("docker");
    expect(resolveDockerExecutable("win32", () => true)).toBe("docker");
    expect(resolveDockerExecutable("linux", () => true)).toBe("docker");
  });

  it("uses fixed shell-free Docker arguments and provisions credentials without leaking tokens", async () => {
    const calls: Array<{
      file: string;
      args: readonly string[];
      sensitive?: boolean;
    }> = [];
    const runner: ProcessRunner = {
      run(file, args, _cwd, sensitive): Promise<ProcessResult> {
        calls.push({
          file,
          args,
          ...(sensitive === undefined ? {} : { sensitive }),
        });
        if (args.includes("ps") && args.includes("-q")) return Promise.resolve({ stdout: "" });
        if (args.includes("ps"))
          return Promise.resolve({ stdout: '{"Health":"healthy"}' });
        if (args.includes("provision")) {
          return Promise.resolve({
            stdout: JSON.stringify({
              access_token: "a".repeat(64),
              refresh_token: "r".repeat(64),
              expires_in: 900,
            }),
          });
        }
        return Promise.resolve({ stdout: "ok" });
      },
    };
    const state = new DesktopStateController(false);
    const acceptProvisioned = vi.fn();
    let attempts = 0;
    const manager = new DesktopRuntimeManager({
      runtime: runtime(),
      environmentPath: path.resolve("C:/synthetic-jobpilot-runtime/.env"),
      deviceId: "synthetic-device-003",
      state,
      runner,
      portAvailable: () => Promise.resolve(true),
      fetcher: vi.fn(() =>
        Promise.resolve(
          new Response("<!doctype html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
        ),
      ),
      authentication: {
        authenticateExisting: vi.fn(() => {
          attempts += 1;
          return attempts === 1
            ? Promise.reject(new Error("companion_not_paired"))
            : Promise.resolve();
        }),
        acceptProvisioned,
      },
      readinessTimeoutMs: 100,
    });

    await manager.start();

    expect(state.get().phase).toBe("ready");
    expect(acceptProvisioned).toHaveBeenCalledOnce();
    expect(calls.every((call) => call.file === "docker")).toBe(true);
    expect(
      calls.some((call) => call.args.join(" ").includes("exec -T backend")),
    ).toBe(true);
    expect(
      calls.find((call) => call.args.includes("provision"))?.sensitive,
    ).toBe(true);
    const serializedArguments = calls.flatMap((call) => call.args).join(" ");
    expect(serializedArguments).not.toContain("a".repeat(64));
    expect(serializedArguments).not.toContain("r".repeat(64));
  });

  it("fails before compose up when another process owns the port", async () => {
    const calls: string[][] = [];
    const runner: ProcessRunner = {
      run(_file, args): Promise<ProcessResult> {
        calls.push([...args]);
        if (args.includes("port"))
          return Promise.reject(new Error("not_owned"));
        return Promise.resolve({ stdout: "ok" });
      },
    };
    const state = new DesktopStateController(false);
    const manager = new DesktopRuntimeManager({
      runtime: runtime(),
      environmentPath: path.resolve("C:/synthetic-jobpilot-runtime/.env"),
      deviceId: "synthetic-device-003",
      state,
      runner,
      portAvailable: () => Promise.resolve(false),
      authentication: {
        authenticateExisting: () => Promise.resolve(),
        acceptProvisioned: () => undefined,
      },
    });

    await expect(manager.start()).rejects.toThrow("port_in_use");
    expect(state.get().errorCode).toBe("port_in_use");
    expect(calls.some((args) => args.includes("up"))).toBe(false);
  });

  it("stops only the validated project and never removes volumes", async () => {
    const calls: string[][] = [];
    const runner: ProcessRunner = {
      run(_file, args): Promise<ProcessResult> {
        calls.push([...args]);
        return Promise.resolve({ stdout: "" });
      },
    };
    const manager = new DesktopRuntimeManager({
      runtime: runtime(),
      environmentPath: path.resolve("C:/synthetic-jobpilot-runtime/.env"),
      deviceId: "synthetic-device-003",
      state: new DesktopStateController(false),
      runner,
      authentication: {
        authenticateExisting: () => Promise.resolve(),
        acceptProvisioned: () => undefined,
      },
    });

    await manager.stop();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("jobpilot");
    expect(calls[0]?.at(-1)).toBe("stop");
    expect(calls[0]).not.toContain("down");
    expect(calls[0]).not.toContain("-v");
  });

  it("rejects arbitrary project overrides", () => {
    expect(
      () =>
        new DesktopRuntimeManager({
          runtime: runtime(),
          environmentPath: "C:/synthetic/.env",
          deviceId: "synthetic-device-003",
          state: new DesktopStateController(false),
          projectOverride: "other-project",
          allowIsolatedProject: true,
          authentication: {
            authenticateExisting: () => Promise.resolve(),
            acceptProvisioned: () => undefined,
          },
        }),
    ).toThrow("runtime_project_override_forbidden");
  });

  it("keeps legacy import available after a core start failure", async () => {
    const state = new DesktopStateController(false);
    const manager = new DesktopRuntimeManager({
      runtime: runtime(),
      environmentPath: path.resolve("C:/synthetic-jobpilot-runtime/.env"),
      deviceId: "synthetic-device-003",
      state,
      runner: {
        run(_file, args): Promise<ProcessResult> {
          if (args.includes("up"))
            return Promise.reject(new Error("synthetic_core_failure"));
          return Promise.resolve({ stdout: "ok" });
        },
      },
      portAvailable: () => Promise.resolve(true),
      recoveryActions: ["import_legacy_config"],
      authentication: {
        authenticateExisting: () => Promise.resolve(),
        acceptProvisioned: () => undefined,
      },
    });

    await expect(manager.start()).rejects.toThrow("core_start_failed");
    expect(state.get().availableActions).toEqual([
      "retry",
      "import_legacy_config",
      "quit",
    ]);
  });

  it("redacts sensitive child-process output on failure", async () => {
    const token = "synthetic-refresh-token-that-must-not-escape";
    const runner = new SpawnProcessRunner();
    let failure = "";
    try {
      await runner.run(
        process.execPath,
        [
          "-e",
          `process.stdout.write(${JSON.stringify(token)}); process.stderr.write(${JSON.stringify(token)}); process.exit(7)`,
        ],
        process.cwd(),
        true,
      );
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    expect(failure).toBe("runtime_sensitive_process_failed");
    expect(failure).not.toContain(token);
  });
});

describe("healthy candidate reuse", () => {
  it.each([false, true, "unknown"] as const)(
    "reuses only exact healthy images; mismatch=%s",
    async (mismatch) => {
      const calls: string[][] = [];
      const containers = ["db", "backend", "frontend"].map((service) => ({
        Config: {
          Image:
            service === "db"
              ? "postgres:17.8-alpine"
              : `jobpilot-${service}:0.3.0`,
          Labels: {
            "com.docker.compose.project": mismatch === "unknown" ? "foreign" : "jobpilot",
            "com.docker.compose.service": service,
          },
        },
        Image:
          mismatch && service === "backend"
            ? "sha256:old"
            : `sha256:${service}`,
        State: { Running: true, Health: { Status: "healthy" } },
      }));
      const authenticateExisting = vi.fn(async () => {});
      const manager = new DesktopRuntimeManager({
        runtime: runtime(),
        environmentPath: "/synthetic/.env",
        deviceId: "synthetic",
        state: new DesktopStateController(false),
        portAvailable: async () => false,
        runner: {
          async run(_file, args) {
            calls.push([...args]);
            if (args.includes("ps") && args.includes("--format"))
              return { stdout: '{"Health":"healthy"}' };
            if (args.includes("ps"))
              return { stdout: "aaaaaaaaaaaa\nbbbbbbbbbbbb\ncccccccccccc" };
            if (args[0] === "inspect")
              return { stdout: JSON.stringify(containers) };
            if (args[0] === "image")
              return {
                stdout: `sha256:${args[2]?.includes("postgres") ? "db" : args[2]?.includes("backend") ? "backend" : "frontend"}`,
              };
            if (args.includes("port")) return { stdout: "127.0.0.1:8080" };
            return { stdout: "ok" };
          },
        },
        fetcher: async () =>
          new Response("<!doctype html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
        authentication: { authenticateExisting, acceptProvisioned: vi.fn() },
      });
      if (mismatch === "unknown") {
        await expect(manager.start()).rejects.toThrow("core_start_failed");
        expect(calls.some(args => args.includes("up"))).toBe(false);
        expect(authenticateExisting).not.toHaveBeenCalled();
        return;
      }
      await manager.start();
      expect(calls.some((args) => args.includes("up"))).toBe(mismatch);
      expect(authenticateExisting).toHaveBeenCalledTimes(1);
    },
  );
});
