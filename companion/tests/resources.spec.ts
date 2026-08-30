import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertCompanionResourcePaths,
  resolveCompanionResourcePaths,
} from "../src/resources";

type ForgeConfig = {
  packagerConfig: {
    ignore: RegExp[];
  };
};

const forgeConfig = createRequire(__filename)(
  "../forge.config.cjs",
) as ForgeConfig;

describe("Companion local resource paths", () => {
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
