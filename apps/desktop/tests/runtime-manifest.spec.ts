import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  loadRuntimeManifest,
  parseRuntimeManifest,
  resolveRuntimeDirectory,
} from "../src/runtime-manifest";

const valid = {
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
};

describe("Runtime Manifest", () => {
  it("loads source runtime resources from the repository above apps/desktop", () => {
    const appRoot = path.resolve(__dirname, "..");
    const directory = resolveRuntimeDirectory(appRoot, false, "/unused");
    const runtime = loadRuntimeManifest(directory);
    expect(directory).toBe(path.resolve(appRoot, "..", ".."));
    expect(existsSync(runtime.composePath)).toBe(true);
    expect(existsSync(runtime.environmentTemplatePath)).toBe(true);
    expect(runtime.manifest.compose_project).toBe("jobpilot");
  });

  it("keeps packaged runtime independent of the source directory", () => {
    const resources = path.resolve("Program Files", "JobPilot", "resources");
    expect(
      resolveRuntimeDirectory(
        path.join(resources, "app.asar"),
        true,
        resources,
      ),
    ).toBe(path.join(resources, "runtime"));
  });

  it("accepts the fixed loopback project and service allowlist", () => {
    expect(parseRuntimeManifest(valid).compose_project).toBe("jobpilot");
  });

  it.each([
    [
      { ...valid, compose_project: "attacker" },
      "runtime_manifest_project_invalid",
    ],
    [
      { ...valid, frontend_origin: "https://example.com" },
      "runtime_manifest_origin_invalid",
    ],
    [
      { ...valid, required_services: ["db", "backend", "attacker"] },
      "runtime_manifest_services_invalid",
    ],
    [
      { ...valid, compose_file: "../compose.yaml" },
      "runtime_manifest_path_invalid",
    ],
    [{ ...valid, unexpected: true }, "runtime_manifest_unknown_field"],
  ])("fails closed for a mutated manifest", (value, code) => {
    expect(() => parseRuntimeManifest(value)).toThrow(code);
  });
});
