import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertRuntimeConfig,
  createPackagedRuntimeConfig,
  importRuntimeConfig,
  legacyRuntimeConfigCandidates,
  parseLegacyComposeWorkingDirectories,
} from "../src/runtime-config";

const template = [
  "POSTGRES_DB=jobpilot",
  "POSTGRES_USER=jobpilot",
  "POSTGRES_PASSWORD=",
  "DATABASE_URL=",
  "CHECKPOINT_DATABASE_URL=",
  "AUTOMATION_MASTER_KEY=",
  "MANUAL_PAIRING_ENABLED=false",
  "",
].join("\n");

const legacyConfig = [
  "POSTGRES_DB=jobpilot",
  "POSTGRES_USER=jobpilot",
  "POSTGRES_PASSWORD=legacy-password",
  "DATABASE_URL=postgresql+asyncpg://jobpilot:legacy-password@db:5432/jobpilot",
  "CHECKPOINT_DATABASE_URL=postgresql://jobpilot:legacy-password@db:5432/jobpilot?sslmode=disable",
  `AUTOMATION_MASTER_KEY=${Buffer.from("k".repeat(32)).toString("base64")}`,
  "MANUAL_PAIRING_ENABLED=false",
  "",
].join("\n");

describe("packaged runtime configuration", () => {
  it("creates required local secrets once without exposing a value through its API", () => {
    const root = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec003-runtime-config-"),
    );
    const templatePath = path.join(root, ".env.desktop.example");
    const configPath = path.join(root, "runtime", ".env");
    writeFileSync(templatePath, template, "utf8");

    createPackagedRuntimeConfig(templatePath, configPath);
    expect(() => {
      assertRuntimeConfig(configPath);
    }).not.toThrow();
    const serialized = readFileSync(configPath, "utf8");
    expect(serialized).toContain("MANUAL_PAIRING_ENABLED=false");
    expect(serialized).not.toMatch(/^AUTOMATION_MASTER_KEY=$/mu);
  });

  it("fails closed instead of overwriting an existing incomplete configuration", () => {
    const root = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec003-runtime-config-"),
    );
    const templatePath = path.join(root, ".env.desktop.example");
    const configPath = path.join(root, ".env");
    writeFileSync(templatePath, template, "utf8");
    writeFileSync(configPath, "POSTGRES_PASSWORD=existing\n", "utf8");

    expect(() => {
      createPackagedRuntimeConfig(templatePath, configPath);
    }).toThrow("runtime_config_incomplete");
    expect(readFileSync(configPath, "utf8")).toBe(
      "POSTGRES_PASSWORD=existing\n",
    );
  });

  it("imports a validated legacy .env and preserves the replaced local config", () => {
    const root = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec003-runtime-config-"),
    );
    const sourcePath = path.join(root, "legacy", ".env");
    const configPath = path.join(root, "runtime", ".env");
    mkdirSync(path.dirname(sourcePath), { recursive: true });
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(sourcePath, legacyConfig, {
      encoding: "utf8",
      flag: "wx",
    });
    writeFileSync(configPath, "POSTGRES_PASSWORD=old\n", { encoding: "utf8" });

    importRuntimeConfig(sourcePath, configPath);
    expect(() => {
      assertRuntimeConfig(configPath);
    }).not.toThrow();
    const backups = readdirSync(path.dirname(configPath)).filter((name) =>
      name.startsWith(".env.backup-"),
    );
    expect(backups).toHaveLength(1);
    const [backup] = backups;
    expect(backup).toBeDefined();
    if (!backup) throw new Error("runtime_config_backup_missing");
    expect(
      readFileSync(path.join(path.dirname(configPath), backup), "utf8"),
    ).toBe("POSTGRES_PASSWORD=old\n");
  });

  it("rejects invalid or ambiguously named legacy configuration files", () => {
    const root = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec003-runtime-config-"),
    );
    const wrongName = path.join(root, "legacy.env");
    const configPath = path.join(root, "runtime", ".env");
    writeFileSync(wrongName, legacyConfig, "utf8");

    expect(() => {
      importRuntimeConfig(wrongName, configPath);
    }).toThrow("runtime_config_source_invalid");
  });

  it("rejects an invalid legacy master key without replacing local state", () => {
    const root = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec003-runtime-config-"),
    );
    const sourcePath = path.join(root, "legacy", ".env");
    const configPath = path.join(root, "runtime", ".env");
    mkdirSync(path.dirname(sourcePath), { recursive: true });
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(
      sourcePath,
      legacyConfig.replace(
        /^AUTOMATION_MASTER_KEY=.*$/mu,
        "AUTOMATION_MASTER_KEY=invalid",
      ),
      "utf8",
    );
    writeFileSync(configPath, legacyConfig, "utf8");

    expect(() => {
      importRuntimeConfig(sourcePath, configPath);
    }).toThrow("runtime_config_master_key_invalid");
    expect(readFileSync(configPath, "utf8")).toBe(legacyConfig);
  });

  it("uses only absolute existing .env files from JobPilot Compose working directories", () => {
    const root = mkdtempSync(
      path.join(os.tmpdir(), "jobpilot-spec003-runtime-config-"),
    );
    const first = path.join(root, "legacy-one");
    const missing = path.join(root, "legacy-missing");
    mkdirSync(first, { recursive: true });
    writeFileSync(path.join(first, ".env"), legacyConfig, "utf8");
    const output = [first, first, "relative/path", missing, ""].join("\n");

    expect(parseLegacyComposeWorkingDirectories(output)).toEqual([
      first,
      missing,
    ]);
    expect(legacyRuntimeConfigCandidates(output)).toEqual([
      path.join(first, ".env"),
    ]);
  });
});
