import type { BossReadOnlyJobCandidate } from "./read-only-job-index";

type DebuggerMessageListener = (
  event: unknown,
  method: string,
  params: unknown,
  sessionId?: string,
) => void;

export interface BossReadOnlyDebuggerPort {
  attach(protocolVersion?: string): void;
  detach(): void;
  isAttached(): boolean;
  off(event: "message", listener: DebuggerMessageListener): unknown;
  on(event: "message", listener: DebuggerMessageListener): unknown;
  sendCommand(
    method: string,
    commandParams?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<unknown>;
}

export interface BossReadOnlyNetworkCaptureTelemetry {
  allowed_request_count: number;
  accepted_response_count: number;
  body_read_count: number;
  parsed_response_count: number;
  reason: string;
}

const JOB_LIST_PATHS = new Set([
  "/wapi/zpgeek/pc/recommend/job/list.json",
  "/wapi/zpgeek/search/joblist.json",
]);
const JOB_LIST_QUERY_NAMES = new Set([
  "scene",
  "query",
  "city",
  "experience",
  "degree",
  "industry",
  "scale",
  "stage",
  "position",
  "salary",
  "multiBusinessDistrict",
  "page",
  "pageSize",
  "jobType",
  "encryptExpectId",
  "mixExpectType",
  "expectInfo",
  "_",
]);

interface FetchRequestPaused {
  requestId?: unknown;
  request?: {
    method?: unknown;
    url?: unknown;
  };
  responseHeaders?: unknown;
  responseStatusCode?: unknown;
}

function isContentTypeHeader(
  value: unknown,
): value is { name: string; value: string } {
  if (!value || typeof value !== "object") return false;
  const header = value as Record<string, unknown>;
  return (
    typeof header["name"] === "string" &&
    typeof header["value"] === "string" &&
    header["name"].toLowerCase() === "content-type"
  );
}

function isAllowedListUrl(value: string, runtimeOrigin: string): boolean {
  try {
    const url = new URL(value);
    const names = [...new Set([...url.searchParams.keys()])];
    const cacheBusters = url.searchParams.getAll("_");
    const cacheBusterValid =
      cacheBusters.length === 0 ||
      (cacheBusters.length === 1 &&
        /^[0-9]{10,20}$/u.test(cacheBusters[0] ?? ""));
    return (
      url.origin === runtimeOrigin &&
      JOB_LIST_PATHS.has(url.pathname) &&
      url.href.length <= 4096 &&
      names.length <= 30 &&
      names.every((name) => JOB_LIST_QUERY_NAMES.has(name)) &&
      cacheBusterValid &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

export function parseBossReadOnlyJobListResponse(
  body: string,
): BossReadOnlyJobCandidate[] {
  if (Buffer.byteLength(body, "utf8") > 2_000_000) return [];
  let payload: unknown;
  try {
    payload = JSON.parse(body) as unknown;
  } catch {
    return [];
  }
  if (!payload || typeof payload !== "object") return [];
  const root = payload as Record<string, unknown>;
  if (root["code"] !== 0) return [];
  const data = root["zpData"];
  if (!data || typeof data !== "object") return [];
  const jobs = (data as Record<string, unknown>)["jobList"];
  if (!Array.isArray(jobs) || jobs.length === 0 || jobs.length > 100) return [];
  const candidates = jobs.flatMap((job): BossReadOnlyJobCandidate[] => {
    if (!job || typeof job !== "object") return [];
    const record = job as Record<string, unknown>;
    const jobId =
      typeof record["encryptJobId"] === "string"
        ? record["encryptJobId"].trim()
        : "";
    const securityId =
      typeof record["securityId"] === "string"
        ? record["securityId"].trim()
        : "";
    const title =
      typeof record["jobName"] === "string" ? record["jobName"].trim() : "";
    const company =
      typeof record["brandName"] === "string" ? record["brandName"].trim() : "";
    const valid =
      /^[0-9A-Za-z_~-]{6,}$/u.test(jobId) &&
      securityId.length >= 16 &&
      securityId.length <= 512 &&
      title.length > 0 &&
      title.length <= 300 &&
      company.length > 0 &&
      company.length <= 300;
    return valid
      ? [{ job_id: jobId, security_id: securityId, title, company }]
      : [];
  });
  return candidates.length === jobs.length ? candidates : [];
}

export class BossReadOnlyNetworkCapture {
  private latestJobs: BossReadOnlyJobCandidate[] = [];
  private telemetry: BossReadOnlyNetworkCaptureTelemetry = {
    allowed_request_count: 0,
    accepted_response_count: 0,
    body_read_count: 0,
    parsed_response_count: 0,
    reason: "network_capture_not_started",
  };
  private attachedHere = false;
  private started = false;

  constructor(
    private readonly debuggerPort: BossReadOnlyDebuggerPort,
    private readonly runtimeOrigin: string,
  ) {}

  private readonly handleMessage = (
    _event: unknown,
    method: string,
    params: unknown,
    sessionId?: string,
  ): void => {
    if (method === "Fetch.requestPaused") {
      void this.capturePausedResponse(params, sessionId);
    }
  };

  async start(): Promise<void> {
    if (this.started) return;
    if (!this.debuggerPort.isAttached()) {
      this.debuggerPort.attach("1.3");
      this.attachedHere = true;
    }
    this.debuggerPort.on("message", this.handleMessage);
    await this.debuggerPort.sendCommand("Fetch.enable", {
      patterns: [...JOB_LIST_PATHS].map((path) => ({
        requestStage: "Response",
        urlPattern: `${this.runtimeOrigin}${path}*`,
      })),
    });
    this.telemetry = {
      allowed_request_count: 0,
      accepted_response_count: 0,
      body_read_count: 0,
      parsed_response_count: 0,
      reason: "network_capture_listening",
    };
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    try {
      await this.debuggerPort.sendCommand("Fetch.disable");
    } catch {
      // The window may already be closed.
    }
    this.debuggerPort.off("message", this.handleMessage);
    if (this.attachedHere && this.debuggerPort.isAttached()) {
      this.debuggerPort.detach();
    }
    this.attachedHere = false;
    this.started = false;
    this.latestJobs = [];
  }

  getLatestJobs(): BossReadOnlyJobCandidate[] {
    return this.latestJobs.map((job) => ({ ...job }));
  }

  getTelemetry(): BossReadOnlyNetworkCaptureTelemetry {
    return { ...this.telemetry };
  }

  private async capturePausedResponse(
    params: unknown,
    sessionId?: string,
  ): Promise<void> {
    if (!params || typeof params !== "object") return;
    const event = params as FetchRequestPaused;
    const requestId =
      typeof event.requestId === "string" ? event.requestId : "";
    if (!requestId) return;
    try {
      const method =
        typeof event.request?.method === "string" ? event.request.method : "";
      const url =
        typeof event.request?.url === "string" ? event.request.url : "";
      if (method !== "GET" || !isAllowedListUrl(url, this.runtimeOrigin))
        return;
      this.telemetry.allowed_request_count += 1;
      this.telemetry.reason = "network_request_seen";

      const contentType = Array.isArray(event.responseHeaders)
        ? ((event.responseHeaders as unknown[]).find(isContentTypeHeader)
            ?.value ?? "")
        : "";
      if (event.responseStatusCode !== 200 || !/json/iu.test(contentType))
        return;
      this.telemetry.accepted_response_count += 1;
      this.telemetry.reason = "network_response_accepted";

      const result = (await this.sendCommand(
        "Fetch.getResponseBody",
        { requestId },
        sessionId,
      )) as { body?: unknown; base64Encoded?: unknown };
      if (typeof result.body !== "string") return;
      const body =
        result.base64Encoded === true
          ? Buffer.from(result.body, "base64").toString("utf8")
          : result.body;
      this.telemetry.body_read_count += 1;
      this.telemetry.reason = "network_body_read";
      const candidates = parseBossReadOnlyJobListResponse(body);
      if (candidates.length > 0) {
        this.latestJobs = candidates;
        this.telemetry.parsed_response_count += 1;
        this.telemetry.reason = "network_response_parsed";
      } else {
        this.telemetry.reason = "network_response_schema_invalid";
      }
    } catch {
      // Capture is diagnostic-only and fails closed.
      this.telemetry.reason = "network_body_unavailable";
    } finally {
      try {
        await this.sendCommand(
          "Fetch.continueRequest",
          { requestId },
          sessionId,
        );
      } catch {
        // The window may already be closed or the request may have resumed.
      }
    }
  }

  private sendCommand(
    method: string,
    commandParams: Record<string, unknown>,
    sessionId?: string,
  ): Promise<unknown> {
    return sessionId
      ? this.debuggerPort.sendCommand(method, commandParams, sessionId)
      : this.debuggerPort.sendCommand(method, commandParams);
  }
}
