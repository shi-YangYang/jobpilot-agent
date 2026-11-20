import type {
  ActionCommand,
  CompanionReadiness,
  ConnectorState,
  PairingResponse,
  SafeNotification,
  SearchReadCounts,
} from "./contracts";

export interface CredentialStore {
  getRefreshToken(): string | null;
  setRefreshToken(value: string): void;
  clear(): void;
}

async function backendFailureCode(response: Response): Promise<string> {
  const base = `backend_${String(response.status)}`;
  if (response.status !== 422) return base;
  try {
    const body = (await response.json()) as unknown;
    if (!body || typeof body !== "object") return base;
    const recordBody = body as Record<string, unknown>;
    const applicationCode = recordBody["code"];
    if (
      typeof applicationCode === "string" &&
      /^[a-z0-9_.-]{1,80}$/u.test(applicationCode)
    ) {
      const fieldErrors = recordBody["field_errors"];
      const firstError = Array.isArray(fieldErrors)
        ? (fieldErrors[0] as unknown)
        : null;
      const field =
        firstError && typeof firstError === "object"
          ? (firstError as Record<string, unknown>)["field"]
          : null;
      const firstField =
        typeof field === "string" && /^[a-z0-9_.-]{1,120}$/iu.test(field)
          ? `:${field}`
          : "";
      return `${base}:${applicationCode}${firstField}`;
    }
    if (!("detail" in recordBody)) return base;
    const detail = recordBody["detail"];
    if (!Array.isArray(detail) || detail.length === 0) return base;
    const first = detail[0] as unknown;
    if (!first || typeof first !== "object") return base;
    const record = first as Record<string, unknown>;
    const type =
      typeof record["type"] === "string" &&
      /^[a-z0-9_.-]{1,80}$/u.test(record["type"])
        ? record["type"]
        : "validation_error";
    const location = Array.isArray(record["loc"])
      ? record["loc"]
          .filter(
            (part): part is string | number =>
              (typeof part === "string" && /^[a-z0-9_-]{1,60}$/iu.test(part)) ||
              (typeof part === "number" && Number.isSafeInteger(part)),
          )
          .slice(0, 8)
          .map(String)
          .join(".")
      : "unknown";
    return `${base}:${location || "unknown"}:${type}`;
  } catch {
    return base;
  }
}

export class BackendClient {
  private accessToken: string | null = null;
  private accessExpiresAt = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly deviceId: string,
    private readonly credentials: CredentialStore,
  ) {
    const url = new URL(baseUrl);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      throw new Error("backend_origin_must_be_loopback");
    }
  }

  async pair(code: string, deviceLabel: string): Promise<void> {
    const response = await this.request<PairingResponse>(
      "/api/companion/pairing",
      {
        method: "POST",
        body: JSON.stringify({
          code,
          device_id: this.deviceId,
          device_label: deviceLabel,
          device_nonce: crypto.randomUUID(),
        }),
      },
      false,
    );
    if (!response.refresh_token)
      throw new Error("pairing_refresh_token_missing");
    this.credentials.setRefreshToken(response.refresh_token);
    this.acceptAccess(response);
  }

  async heartbeat(
    connectorState: ConnectorState,
    reason?: string,
  ): Promise<void> {
    await this.authenticated("/api/companion/heartbeat", {
      method: "POST",
      body: JSON.stringify({
        device_id: this.deviceId,
        connector_version: "boss-web-v2026.08",
        connector_state: connectorState,
        compatibility_reason: reason,
      }),
    });
  }

  async claim(goalSearchOnly = false): Promise<ActionCommand | null> {
    return this.authenticated<ActionCommand | null>(
      goalSearchOnly
        ? "/api/companion/commands/claim?goal_search_only=true"
        : "/api/companion/commands/claim",
      {
        method: "POST",
        body: JSON.stringify({ device_id: this.deviceId }),
      },
    );
  }

  async claimExactSmoke(actionId: string): Promise<ActionCommand | null> {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
        actionId,
      )
    ) {
      throw new Error("smoke_action_id_invalid");
    }
    return this.authenticated<ActionCommand | null>(
      `/api/companion/commands/${actionId}/claim`,
      {
        method: "POST",
        body: JSON.stringify({ device_id: this.deviceId }),
      },
    );
  }

  async readiness(): Promise<CompanionReadiness> {
    return this.authenticated<CompanionReadiness>("/api/companion/readiness");
  }

  acceptProvisioned(response: PairingResponse): void {
    if (!response.refresh_token)
      throw new Error("provisioned_refresh_token_missing");
    this.credentials.setRefreshToken(response.refresh_token);
    this.acceptAccess(response);
  }

  async revoke(): Promise<void> {
    await this.authenticated("/api/companion/session/revoke", {
      method: "POST",
    });
    this.clearCredentials();
  }

  async result(
    actionId: string,
    status: "succeeded" | "failed" | "unknown",
    resultCode: string,
    searchRead?: SearchReadCounts,
  ): Promise<void> {
    await this.authenticated(`/api/companion/commands/${actionId}/result`, {
      method: "POST",
      body: JSON.stringify({
        status,
        result_code: resultCode,
        search_read: searchRead,
      }),
    });
  }

  async prepareAttachment(
    conversationId: string,
    filePath: string,
    version: string,
  ): Promise<{ id: string; summary: string }> {
    return this.authenticated(
      `/api/automation/conversations/${conversationId}/attachment-approval`,
      {
        method: "POST",
        body: JSON.stringify({ file_path: filePath, file_version: version }),
      },
    );
  }

  async notifications(): Promise<SafeNotification[]> {
    return this.authenticated("/api/companion/notifications");
  }

  async notificationDisplayed(id: string): Promise<void> {
    await this.authenticated(`/api/companion/notifications/${id}/displayed`, {
      method: "POST",
    });
  }

  async event<T extends Record<string, unknown> = Record<string, unknown>>(
    eventId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<T> {
    return this.authenticated<T>("/api/companion/events", {
      method: "POST",
      body: JSON.stringify({
        event_id: eventId,
        event_type: eventType,
        payload,
      }),
    });
  }

  clearCredentials(): void {
    this.accessToken = null;
    this.accessExpiresAt = 0;
    this.credentials.clear();
  }

  isPaired(): boolean {
    return Boolean(this.accessToken || this.credentials.getRefreshToken());
  }

  private async authenticated<T = unknown>(
    path: string,
    init?: RequestInit,
  ): Promise<T> {
    await this.ensureAccess();
    return this.request<T>(path, init, true);
  }

  private async ensureAccess(): Promise<void> {
    if (this.accessToken && this.accessExpiresAt > Date.now() + 30_000) return;
    const refreshToken = this.credentials.getRefreshToken();
    if (!refreshToken) throw new Error("companion_not_paired");
    const response = await this.request<PairingResponse>(
      "/api/companion/pairing/refresh",
      {
        method: "POST",
        body: JSON.stringify({
          refresh_token: refreshToken,
          device_id: this.deviceId,
        }),
      },
      false,
    );
    this.acceptAccess(response);
  }

  private acceptAccess(response: PairingResponse): void {
    this.accessToken = response.access_token;
    this.accessExpiresAt = Date.now() + response.expires_in * 1000;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    authenticated: boolean,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Content-Type", "application/json");
    if (authenticated) {
      if (!this.accessToken) throw new Error("access_token_missing");
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    }
    const response = await fetch(new URL(path, this.baseUrl), {
      ...init,
      headers,
    });
    if (!response.ok) {
      if (response.status === 401 && authenticated) {
        this.accessToken = null;
        this.accessExpiresAt = 0;
      }
      throw new Error(await backendFailureCode(response));
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}
