import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: "electron.e2e.ts",
  timeout: 30_000,
  workers: 1,
  reporter: [["list"]],
});
