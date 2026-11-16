const { copyFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const configuredElectronZipDir = process.env.JOBPILOT_ELECTRON_ZIP_DIR;
const runtimeResources = [
  ["../../compose.desktop.yaml", "compose.desktop.yaml"],
  ["../../runtime-manifest.json", "runtime-manifest.json"],
  ["../../.env.desktop.example", ".env.desktop.example"],
];

module.exports = {
  packagerConfig: {
    asar: true,
    name: "JobPilotCompanion",
    executableName: "JobPilotCompanion",
    ignore: [
      /^\/\.tools/,
      /^\/\.tmp-[^/]*-user-data(?:\/|$)/,
      /^\/tests/,
      /^\/dist\/tests/,
      /^\/test-results/,
    ],
    download: {
      checksums: {
        "electron-v43.4.1-win32-x64.zip":
          "c2ef9a5f65472c34d14bd3e67b7d14e66b0c01f124aba45263d6a4232160e13a",
      },
    },
    ...(configuredElectronZipDir
      ? { electronZipDir: configuredElectronZipDir }
      : {}),
  },
  hooks: {
    postPackage: async (_forgeConfig, packageResult) => {
      for (const outputPath of packageResult.outputPaths) {
        const targetDirectory = path.join(outputPath, "resources", "runtime");
        mkdirSync(targetDirectory, { recursive: true });
        for (const [source, target] of runtimeResources) {
          copyFileSync(
            path.resolve(__dirname, source),
            path.join(targetDirectory, target),
          );
        }
      }
    },
  },
  rebuildConfig: {},
  makers: [
    {
      name: "@electron-forge/maker-squirrel",
      config: {
        name: "JobPilotCompanion",
        authors: "JobPilot-Agent contributors",
        description: "JobPilot unified desktop application (unsigned)",
      },
    },
  ],
};
