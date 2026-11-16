import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertCompanionResourcePaths,
  resolveCompanionResourcePaths,
} from "../src/resources";
import { loadRuntimeManifest } from "../src/runtime-manifest";

type ForgeConfig = {
  packagerConfig: {
    ignore: RegExp[];
  };
  hooks: {
    postPackage: (
      config: unknown,
      result: { outputPaths: string[] },
    ) => Promise<void>;
  };
};

const forgeConfig = createRequire(__filename)(
  "../forge.config.cjs",
) as ForgeConfig;

describe("Companion local resource paths", () => {
  it("copies only the fixed runtime resources into each packaged output", async () => {
    const output = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec004-package-"),
    );
    try {
      const outputPaths = [
        path.join(output, "first"),
        path.join(output, "second"),
      ];
      await forgeConfig.hooks.postPackage({}, { outputPaths });
      for (const outputPath of outputPaths) {
        const runtimeDirectory = path.join(outputPath, "resources", "runtime");
        expect(readdirSync(runtimeDirectory).sort()).toEqual([
          ".env.desktop.example",
          "compose.desktop.yaml",
          "runtime-manifest.json",
        ]);
        const runtime = loadRuntimeManifest(runtimeDirectory);
        expect(runtime.manifest.compose_project).toBe("jobpilot");
        for (const name of readdirSync(runtimeDirectory)) {
          expect(readFileSync(path.join(runtimeDirectory, name))).toEqual(
            readFileSync(path.resolve(__dirname, "..", "..", "..", name)),
          );
        }
      }
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });

  it.each([
    ["development", path.join(process.cwd(), "development root")],
    [
      "packaged",
      path.join(
        process.cwd(),
        "Program Files",
        "JobPilot Companion",
        "resources",
        "app.asar",
      ),
    ],
  ])("resolves %s resources from the explicit app root", (_name, appRoot) => {
    const resources = resolveCompanionResourcePaths(appRoot);

    expect(resources).toEqual({
      appRoot: path.resolve(appRoot),
      controlHtml: path.join(path.resolve(appRoot), "src", "control.html"),
      controlScript: path.join(
        path.resolve(appRoot),
        "dist",
        "src",
        "control.js",
      ),
      bootstrapHtml: path.join(path.resolve(appRoot), "src", "bootstrap.html"),
      bootstrapScript: path.join(
        path.resolve(appRoot),
        "dist",
        "src",
        "bootstrap.js",
      ),
      preloadScript: path.join(
        path.resolve(appRoot),
        "dist",
        "src",
        "preload.js",
      ),
    });
  });

  it("keeps development source layout aligned with runtime paths", () => {
    const appRoot = path.resolve(__dirname, "..");
    const resources = resolveCompanionResourcePaths(appRoot);

    expect(existsSync(resources.controlHtml)).toBe(true);
    expect(existsSync(path.join(appRoot, "src", "preload.ts"))).toBe(true);
    expect(path.relative(appRoot, resources.controlHtml)).toBe(
      path.join("src", "control.html"),
    );
    expect(path.relative(appRoot, resources.controlScript)).toBe(
      path.join("dist", "src", "control.js"),
    );
    expect(path.relative(appRoot, resources.preloadScript)).toBe(
      path.join("dist", "src", "preload.js"),
    );
  });

  it("accepts a complete control and preload resource pair", () => {
    const resources = resolveCompanionResourcePaths(
      path.join(process.cwd(), "complete app.asar"),
    );

    expect(assertCompanionResourcePaths(resources, () => true)).toBe(resources);
  });

  it("fails synchronously and names every missing required resource", () => {
    const resources = resolveCompanionResourcePaths(
      path.join(process.cwd(), "missing app.asar"),
    );

    expect(() => assertCompanionResourcePaths(resources, () => false)).toThrow(
      "companion_required_resource_missing:control_html,control_script,bootstrap_html,bootstrap_script,preload_script",
    );
  });
});

describe("Companion package privacy boundary", () => {
  it.each([
    ["/.tmp-public-window-user-data", true],
    ["/.tmp-public-window-user-data/Network/Cookies", true],
    ["/.tmp--user-data/Cache/data_0", true],
    ["/nested/.tmp-public-window-user-data/Network/Cookies", false],
    ["/.tmp-public-window-user-database/Network/Cookies", false],
    ["/src/user-data.ts", false],
  ])("applies the Forge ignore boundary to %s", (entry, expected) => {
    const ignored = forgeConfig.packagerConfig.ignore.some((pattern) =>
      pattern.test(entry),
    );

    expect(ignored).toBe(expected);
  });
});
