import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const requiredSecretKeys = [
  "POSTGRES_PASSWORD",
  "DATABASE_URL",
  "CHECKPOINT_DATABASE_URL",
  "AUTOMATION_MASTER_KEY",
] as const;

function parseEnvironment(serialized: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const rawLine of serialized.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) throw new Error("runtime_config_invalid");
    const key = line.slice(0, separator).trim();
    if (!/^[A-Z][A-Z0-9_]{0,79}$/u.test(key) || values.has(key)) {
      throw new Error("runtime_config_invalid");
    }
    values.set(key, line.slice(separator + 1).trim());
  }
  return values;
}

function unquote(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function validateDatabaseUrl(
  serialized: string,
  expectedProtocol: "postgresql+asyncpg:" | "postgresql:",
  expectedUser: string,
  expectedPassword: string,
  expectedDatabase: string,
): void {
  let value: URL;
  try {
    value = new URL(unquote(serialized));
  } catch {
    throw new Error("runtime_config_database_invalid");
  }
  if (
    value.protocol !== expectedProtocol ||
    value.hostname !== "db" ||
    decodeURIComponent(value.username) !== expectedUser ||
    decodeURIComponent(value.password) !== expectedPassword ||
    decodeURIComponent(value.pathname) !== `/${expectedDatabase}` ||
    value.hash
  ) {
    throw new Error("runtime_config_database_invalid");
  }
}

function validateMasterKey(serialized: string): void {
  const value = unquote(serialized);
  if (!/^(?:[A-Za-z0-9+/]{4}){10}[A-Za-z0-9+/]{3}=$/u.test(value)) {
    throw new Error("runtime_config_master_key_invalid");
  }
  if (Buffer.from(value, "base64").length !== 32) {
    throw new Error("runtime_config_master_key_invalid");
  }
}

export function assertRuntimeConfig(configPath: string): void {
  let values: Map<string, string>;
  try {
    values = parseEnvironment(readFileSync(configPath, "utf8"));
  } catch {
    throw new Error("runtime_config_unreadable");
  }
  if (requiredSecretKeys.some((key) => !values.get(key))) {
    throw new Error("runtime_config_incomplete");
  }
  const database = unquote(values.get("POSTGRES_DB") ?? "jobpilot");
  const user = unquote(values.get("POSTGRES_USER") ?? "jobpilot");
  const password = unquote(values.get("POSTGRES_PASSWORD") ?? "");
  if (
    !/^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$/u.test(database) ||
    !/^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$/u.test(user) ||
    password.length < 1 ||
    password.length > 256
  ) {
    throw new Error("runtime_config_database_invalid");
  }
  validateDatabaseUrl(
    values.get("DATABASE_URL") ?? "",
    "postgresql+asyncpg:",
    user,
    password,
    database,
  );
  validateDatabaseUrl(
    values.get("CHECKPOINT_DATABASE_URL") ?? "",
    "postgresql:",
    user,
    password,
    database,
  );
  validateMasterKey(values.get("AUTOMATION_MASTER_KEY") ?? "");
}

export function createPackagedRuntimeConfig(
  templatePath: string,
  configPath: string,
): void {
  if (existsSync(configPath)) {
    assertRuntimeConfig(configPath);
    return;
  }
  const template = parseEnvironment(readFileSync(templatePath, "utf8"));
  const password = randomBytes(24).toString("base64url");
  const masterKey = randomBytes(32).toString("base64");
  template.set("POSTGRES_PASSWORD", password);
  template.set(
    "DATABASE_URL",
    `postgresql+asyncpg://jobpilot:${password}@db:5432/jobpilot`,
  );
  template.set(
    "CHECKPOINT_DATABASE_URL",
    `postgresql://jobpilot:${password}@db:5432/jobpilot?sslmode=disable`,
  );
  template.set("AUTOMATION_MASTER_KEY", masterKey);
  template.set("MANUAL_PAIRING_ENABLED", "false");
  mkdirSync(path.dirname(configPath), { recursive: true });
  const temporaryPath = `${configPath}.tmp`;
  const body = `${[...template.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}\n`;
  writeFileSync(temporaryPath, body, { encoding: "utf8", mode: 0o600 });
  renameSync(temporaryPath, configPath);
  assertRuntimeConfig(configPath);
}

export function importRuntimeConfig(
  sourcePath: string,
  configPath: string,
): void {
  if (path.basename(sourcePath) !== ".env") {
    throw new Error("runtime_config_source_invalid");
  }
  assertRuntimeConfig(sourcePath);
  mkdirSync(path.dirname(configPath), { recursive: true });
  const temporaryPath = `${configPath}.importing`;
  writeFileSync(temporaryPath, readFileSync(sourcePath), { mode: 0o600 });
  const backupPath = `${configPath}.backup-${String(Date.now())}`;
  const hadExistingConfig = existsSync(configPath);
  try {
    if (hadExistingConfig) renameSync(configPath, backupPath);
    renameSync(temporaryPath, configPath);
    assertRuntimeConfig(configPath);
  } catch {
    if (
      !existsSync(configPath) &&
      hadExistingConfig &&
      existsSync(backupPath)
    ) {
      renameSync(backupPath, configPath);
    }
    throw new Error("runtime_config_import_failed");
  }
}

export function parseLegacyComposeWorkingDirectories(output: string): string[] {
  const directories = new Set<string>();
  for (const rawLine of output.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || !path.isAbsolute(line) || line.includes("\0")) continue;
    directories.add(path.resolve(line));
  }
  return [...directories];
}

export function legacyRuntimeConfigCandidates(output: string): string[] {
  return parseLegacyComposeWorkingDirectories(output)
    .map((directory) => path.join(directory, ".env"))
    .filter((candidate) => existsSync(candidate));
}
