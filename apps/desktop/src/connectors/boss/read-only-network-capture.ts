import type { BossSearchCandidate } from "./read-only-job-index";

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

type MethodCounts = Record<"get" | "post" | "options" | "other", number>;
export type PageListMethodCounts = Record<"keyword" | "recommend", MethodCounts>;

export interface BossReadOnlyNetworkCaptureTelemetry {
  page_method_counts: PageListMethodCounts;
  listed_description_count: number | null;
  allowed_request_count: number;
  accepted_response_count: number;
  body_read_count: number;
  parsed_response_count: number;
  reason: string;
}

const KEYWORD_LIST_PATH = "/wapi/zpgeek/search/joblist.json";
const RECOMMEND_LIST_PATH = "/wapi/zpgeek/pc/recommend/job/list.json";
const JOB_LIST_PATHS = new Set([RECOMMEND_LIST_PATH, KEYWORD_LIST_PATH]);

function emptyMethodCounts(): PageListMethodCounts {
  return {
    keyword: { get: 0, post: 0, options: 0, other: 0 },
    recommend: { get: 0, post: 0, options: 0, other: 0 },
  };
}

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

const PAGE_FILTERS = [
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
] as const;

interface FetchRequestPaused {
  requestId?: unknown;
  networkId?: unknown;
  request?: {
    method?: unknown;
    url?: unknown;
  };
  responseHeaders?: unknown;
  responseStatusCode?: unknown;
  responseErrorReason?: unknown;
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

type ValidatedList = { jobs: BossSearchCandidate[]; listedDescriptionCount: number };

function validatedJobListResponse(
  body: string,
  listOnly = false,
): ValidatedList | null {
  if (Buffer.byteLength(body, "utf8") > 2_000_000) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(body) as unknown;
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (root["code"] !== 0) return null;
  const data = root["zpData"];
  if (!data || typeof data !== "object") return null;
  const jobs = (data as Record<string, unknown>)["jobList"];
  if (!Array.isArray(jobs) || jobs.length > 100) return null;
  let listedDescriptionCount = 0;
  const candidates = jobs.flatMap((job): BossSearchCandidate[] => {
    if (!job || typeof job !== "object") return [];
    const record = job as Record<string, unknown>;
    const jobId =
      typeof record["encryptJobId"] === "string"
        ? record["encryptJobId"].trim()
        : "";
    const securityId =
      !listOnly && typeof record["securityId"] === "string"
        ? record["securityId"].trim()
        : "";
    const title =
      typeof record["jobName"] === "string" ? record["jobName"].trim() : "";
    const company =
      typeof record["brandName"] === "string" ? record["brandName"].trim() : "";
    const valid =
      /^[0-9A-Za-z_~-]{6,}$/u.test(jobId) &&
      (listOnly || (securityId.length >= 16 && securityId.length <= 512)) &&
      title.length > 0 &&
      title.length <= 300 &&
      company.length > 0 &&
      company.length <= 300;
    if (!valid) return [];
    const description = record["postDescription"];
    if (typeof description === "string" && description.length <= 20000 && description.trim().length >= 40)
      listedDescriptionCount++;
    return listOnly ? [{ job_id: jobId, title, company, list_only: true }] : [{ job_id: jobId, security_id: securityId, title, company }];
  });
  if (listOnly && new Set(candidates.map(job => job.job_id)).size !== candidates.length) return null;
  return candidates.length === jobs.length ? { jobs: candidates, listedDescriptionCount } : null;
}

export function parseBossReadOnlyJobListResponse(
  body: string,
): BossSearchCandidate[] {
  return validatedJobListResponse(body)?.jobs ?? [];
}

export class BossReadOnlyNetworkCapture {
  private latestList: ValidatedList | null = null;
  private pageMethods = emptyMethodCounts();
  private onSearchPage = false;
  private searchPageKey = "";
  private pageFilters = new URLSearchParams();
  private currentRequest: { key: string; method: string; url: string } | null = null;
  private telemetry = {
    allowed_request_count: 0,
    accepted_response_count: 0,
    body_read_count: 0,
    parsed_response_count: 0,
    reason: "network_capture_not_started",
  };
  private attachedHere = false;
  private started = false;
  private starting: Promise<void> | null = null;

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
    if (!this.starting)
      this.starting = this.enable().finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  private async enable(): Promise<void> {
    if (!this.debuggerPort.isAttached()) {
      this.debuggerPort.attach("1.3");
      this.attachedHere = true;
    }
    this.debuggerPort.on("message", this.handleMessage);
    try {
      await this.debuggerPort.sendCommand("Fetch.enable", {
        patterns: [...JOB_LIST_PATHS].map((path) => ({
          requestStage: "Request",
          urlPattern: `${this.runtimeOrigin}${path}*`,
        })),
      });
    } catch (error) {
      this.debuggerPort.off("message", this.handleMessage);
      if (this.attachedHere && this.debuggerPort.isAttached())
        this.debuggerPort.detach();
      this.attachedHere = false;
      throw error;
    }
    this.pageMethods = emptyMethodCounts();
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
    if (this.starting) await this.starting;
    if (!this.started) return;
    this.currentRequest = null;
    this.onSearchPage = false;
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
    this.latestList = null;
  }

  getLatestJobs(): BossSearchCandidate[] {
    return this.getValidatedJobs() ?? [];
  }

  getValidatedJobs(): BossSearchCandidate[] | null {
    return this.latestList?.jobs.map((job) => ({ ...job })) ?? null;
  }

  navigate(pageUrl: string, committed = true, sameDocument = false): void {
    const page = URL.canParse(pageUrl) ? new URL(pageUrl) : null;
    const path = page?.origin === this.runtimeOrigin ? page.pathname : "";
    const isSearch = /^\/web\/geek\/jobs?(?:\/|$)/u.test(path);
    const key = committed && isSearch && page ? path + page.search : "";
    if (sameDocument && key && key === this.searchPageKey) return;
    this.searchPageKey = key;
    this.pageFilters = new URLSearchParams();
    if (key && page) {
      for (const name of PAGE_FILTERS) {
        for (const value of page.searchParams.getAll(name))
          this.pageFilters.append(name, value);
      }
    }
    this.onSearchPage = Boolean(key);
    this.currentRequest = null;
    if (path.startsWith("/job_detail/")) return;
    this.latestList = null;
    this.pageMethods = emptyMethodCounts();
    this.telemetry = {
      allowed_request_count: 0,
      accepted_response_count: 0,
      body_read_count: 0,
      parsed_response_count: 0,
      reason: "network_capture_listening",
    };
  }

  getTelemetry(): BossReadOnlyNetworkCaptureTelemetry {
    return {
      ...this.telemetry,
      page_method_counts: { keyword: { ...this.pageMethods.keyword }, recommend: { ...this.pageMethods.recommend } },
      listed_description_count: this.latestList?.listedDescriptionCount ?? null,
    };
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
    const networkId =
      typeof event.networkId === "string" ? event.networkId : requestId;
    const key = JSON.stringify([sessionId, networkId]);
    let interceptResponse = false;
    let batch: { key: string; method: string; url: string } | null = null;
    try {
      if (!this.onSearchPage) return;
      const method =
        typeof event.request?.method === "string" ? event.request.method : "";
      const url =
        typeof event.request?.url === "string" ? event.request.url : "";
      const responseStage =
        event.responseStatusCode !== undefined ||
        event.responseErrorReason !== undefined;
      const endpoint = URL.canParse(url) ? new URL(url) : null;
      const listOnly = method === "POST" && !sessionId && endpoint?.pathname === KEYWORD_LIST_PATH &&
        this.pageFilters.getAll("query").length === 1 && Boolean(this.pageFilters.get("query")?.trim());
      const allowedMethod = method === "GET" || listOnly;
      if (!responseStage) {
        // Endpoint/method observations are page-epoch counts, not attribution to
        // a keyword. Never inspect the request body; list-only rows must match visible cards.
        if (endpoint?.origin === this.runtimeOrigin && !endpoint.username && !endpoint.password) {
          const kind = endpoint.pathname === KEYWORD_LIST_PATH ? "keyword" :
            endpoint.pathname === RECOMMEND_LIST_PATH ? "recommend" : null;
          if (kind) {
            const bucket = method === "GET" ? "get" : method === "POST" ? "post" :
              method === "OPTIONS" ? "options" : "other";
            this.pageMethods[kind][bucket]++;
          }
        }
        const allowedUrl = isAllowedListUrl(url, this.runtimeOrigin);
        if (allowedUrl) {
          const params = new URL(url).searchParams;
          for (const name of PAGE_FILTERS) {
            const expected = this.pageFilters.getAll(name);
            const actual = params.getAll(name);
            if (name !== "query" && expected.length === 0) continue;
            if (method !== "GET" && actual.length === 0) continue;
            if (
              expected.length !== actual.length ||
              expected.some(
                (value, index) => value.trim() !== actual[index]?.trim(),
              )
            )
              return;
          }
        }
        if (!allowedMethod || !allowedUrl) {
          this.telemetry.reason =
            !allowedMethod
              ? "network_method_outside_read_scope"
              : "network_url_outside_read_scope";
          return;
        }
        // Only an eligible replacement batch can supersede a current search.
        this.latestList = null;
        this.currentRequest = { key, method, url };
        this.telemetry.allowed_request_count += 1;
        this.telemetry.reason = "network_request_seen";
        interceptResponse = true;
        return;
      }
      batch = this.currentRequest;
      if (
        batch?.key !== key ||
        !allowedMethod || batch.method !== method || batch.url !== url ||
        !isAllowedListUrl(url, this.runtimeOrigin)
      ) {
        batch = null; // A rejected response does not finish the accepted batch.
        return;
      }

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
      if (this.currentRequest !== batch || typeof result.body !== "string")
        return;
      const body =
        result.base64Encoded === true
          ? Buffer.from(result.body, "base64").toString("utf8")
          : result.body;
      this.telemetry.body_read_count += 1;
      this.telemetry.reason = "network_body_read";
      this.latestList = validatedJobListResponse(body, listOnly);
      if (this.latestList !== null) {
        this.telemetry.parsed_response_count += 1;
        this.telemetry.reason = "network_response_parsed";
      } else {
        this.telemetry.reason = "network_response_schema_invalid";
      }
    } catch {
      // Capture is diagnostic-only and fails closed.
      if (batch && batch === this.currentRequest)
        this.telemetry.reason = "network_body_unavailable";
    } finally {
      if (batch && batch === this.currentRequest && batch.key === key)
        this.currentRequest = null;
      try {
        await this.sendCommand(
          "Fetch.continueRequest",
          interceptResponse
            ? { requestId, interceptResponse: true }
            : { requestId },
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
