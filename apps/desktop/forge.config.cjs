const { copyFileSync, cpSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const configuredElectronZipDir = process.env.JOBPILOT_ELECTRON_ZIP_DIR;
// Build-time override for a locally built candidate; never read at runtime.
const runtimeSourceDirectory = path.resolve(
  process.env.JOBPILOT_RUNTIME_SOURCE_DIR || path.join(__dirname, "../.."),
);
const runtimeResources = [
  "compose.desktop.yaml",
  "runtime-manifest.json",
  ".env.desktop.example",
];

module.exports = {
  ...(process.env.JOBPILOT_DESKTOP_OUT_DIR
    ? { outDir: process.env.JOBPILOT_DESKTOP_OUT_DIR }
    : {}),
  packagerConfig: {
    asar: true,
    name: "JobPilotCompanion",
    executableName: "JobPilotCompanion",
    ignore: [
      // The source output remains excluded when Forge writes elsewhere.
      /^\/out(?:\/|$)/,
      /^\/\.tools/,
      /^\/\.tmp-[^/]*-user-data(?:\/|$)/,
      /^\/tests/,
      /^\/dist\/tests/,
      /^\/test-results/,
      /^\/(?:__pycache__|\.cache|\.pytest_cache|\.ruff_cache|\.vite|coverage|playwright-report)(?:\/|$)/,
    ],
    download: {
      checksums: {
        "electron-v43.4.1-win32-x64.zip":
          "c2ef9a5f65472c34d14bd3e67b7d14e66b0c01f124aba45263d6a4232160e13a",
        "electron-v43.4.1-darwin-arm64.zip":
          "fe3cac8cbfd9ba1739fac6c69166cf30848741f93cbe251d800ae6ef7cebb64b",
      },
    },
    ...(configuredElectronZipDir
      ? { electronZipDir: configuredElectronZipDir }
      : {}),
  },
  hooks: {
    postPackage: async (_forgeConfig, packageResult) => {
      for (const outputPath of packageResult.outputPaths) {
        const targetDirectory = path.join(
          outputPath,
          ...(packageResult.platform === "darwin"
            ? ["JobPilotCompanion.app", "Contents", "Resources"]
            : ["resources"]),
          "runtime",
        );
        mkdirSync(targetDirectory, { recursive: true });
        if (process.env.JOBPILOT_STANDALONE_RESOURCES) {
          cpSync(process.env.JOBPILOT_STANDALONE_RESOURCES, targetDirectory, {
            recursive: true,
            verbatimSymlinks: true,
          });
          continue;
        }
        for (const resource of runtimeResources) {
          copyFileSync(
            path.join(runtimeSourceDirectory, resource),
            path.join(targetDirectory, resource),
          );
        }
      }
    },
  },
  rebuildConfig: {},
  makers: [
    {
      name: "@electron-forge/maker-squirrel",
      platforms: ["win32"],
      config: {
        name: "JobPilotCompanion",
        authors: "JobPilot-Agent contributors",
        description: "JobPilot unified desktop application (unsigned)",
      },
    },
    {
      name: "@electron-forge/maker-dmg",
      platforms: ["darwin"],
      config: { name: "JobPilotCompanion", format: "ULFO" },
    },
  ],
};
