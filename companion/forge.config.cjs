const configuredElectronZipDir = process.env.JOBPILOT_ELECTRON_ZIP_DIR;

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
  rebuildConfig: {},
  makers: [
    {
      name: "@electron-forge/maker-squirrel",
      config: {
        name: "JobPilotCompanion",
        authors: "JobPilot-Agent contributors",
        description:
          "JobPilot controlled recruiting automation companion (unsigned)",
      },
    },
  ],
};
