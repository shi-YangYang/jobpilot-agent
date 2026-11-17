import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: ["electron.e2e.ts", "desktop.e2e.ts", "standalone.e2e.ts"],
  timeout: 180_000,
  workers: 1,
  reporter: [["list"]],
});
