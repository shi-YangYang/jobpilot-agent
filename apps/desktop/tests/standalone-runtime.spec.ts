import { describe, it, expect } from "vitest";
import net from "node:net";
import { StandaloneRuntimeManager } from "../src/standalone-runtime";
import { DesktopStateController } from "../src/desktop-state";
import { parseRuntimeManifest } from "../src/runtime-manifest";

describe("standalone runtime boundary", () => {
  it("validates the standalone origin and refuses unrelated occupied services", async () => {
    const manifest = parseRuntimeManifest({
      schema_version: 1,
      app_version: "0.3.0",
      runtime_kind: "standalone",
      frontend_origin: "http://127.0.0.1:8080",
    });
    expect(manifest.runtime_kind).toBe("standalone");
    expect(() =>
      parseRuntimeManifest({
        ...manifest,
        frontend_origin: "https://evil.invalid",
      }),
    ).toThrow();
    const server = net.createServer();
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("test_address_invalid");
    manifest.frontend_origin = `http://127.0.0.1:${address.port}`;
    const state = new DesktopStateController(false);
    const manager = new StandaloneRuntimeManager({
      runtime: {
        manifest,
        runtimeDirectory: "/not-a-runtime",
        composePath: "unused",
        environmentTemplatePath: "unused",
      },
      environmentPath: "/not-a-user-data/.env",
      deviceId: "synthetic-test",
      state,
      authentication: {
        authenticateExisting: async () => {
          throw new Error("must_not_connect");
        },
        acceptProvisioned: () => {
          throw new Error("must_not_provision");
        },
      },
    });
    try {
      await expect(manager.start()).rejects.toThrow("port_in_use");
      expect(state.get()).toMatchObject({
        phase: "recoverable_error",
        backendReady: false,
        errorCode: "port_in_use",
      });
      expect(server.listening).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
