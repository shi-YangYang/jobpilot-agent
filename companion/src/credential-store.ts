import { readFileSync, renameSync, writeFileSync } from "node:fs";

import { safeStorage } from "electron";

import type { CredentialStore } from "./backend-client";

export class SafeCredentialStore implements CredentialStore {
  constructor(private readonly path: string) {}

  getRefreshToken(): string | null {
    try {
      if (!safeStorage.isEncryptionAvailable()) return null;
      const encrypted = Buffer.from(readFileSync(this.path, "utf8"), "base64");
      return safeStorage.decryptString(encrypted);
    } catch {
      return null;
    }
  }

  setRefreshToken(value: string): void {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error("safe_storage_unavailable");
    const temporary = `${this.path}.tmp`;
    writeFileSync(
      temporary,
      safeStorage.encryptString(value).toString("base64"),
      {
        encoding: "utf8",
        mode: 0o600,
      },
    );
    renameSync(temporary, this.path);
  }

  clear(): void {
    try {
      writeFileSync(this.path, "", { encoding: "utf8", mode: 0o600 });
    } catch {
      // Missing or inaccessible credential state is already equivalent to signed out.
    }
  }
}
