import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { createBossReadOnlyValueProbeScript, type BossReadOnlyValueProbe } from "../src/connectors/boss/value-probe";

import {
  BossReadOnlyNetworkCapture,
  type BossReadOnlyDebuggerPort,
} from "../src/connectors/boss/read-only-network-capture";
import { BOSS_ORIGIN } from "../src/connectors/boss/selectors";

type MessageListener = Parameters<BossReadOnlyDebuggerPort["on"]>[1];

class FakeDebuggerPort implements BossReadOnlyDebuggerPort {
  attached = false;
  commands: Array<{ method: string; params?: Record<string, unknown> }> = [];
  listener: MessageListener | null = null;
  responseBody = "";

  attach(): void {
    this.attached = true;
  }

  detach(): void {
    this.attached = false;
  }

  isAttached(): boolean {
    return this.attached;
  }

  off(_event: "message", listener: MessageListener): void {
    if (this.listener === listener) this.listener = null;
  }

  on(_event: "message", listener: MessageListener): void {
    this.listener = listener;
  }

  sendCommand(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown> {
    this.commands.push(params ? { method, params } : { method });
    if (method === "Fetch.getResponseBody") {
      return Promise.resolve({ body: this.responseBody, base64Encoded: false });
    }
    return Promise.resolve({});
  }

  emit(method: string, params: unknown, sessionId?: string): void {
    this.listener?.({}, method, params, sessionId);
  }
}

describe("read-only BOSS network capture", () => {
  it("captures the original bounded job list response at the response stage", async () => {
    const debuggerPort = new FakeDebuggerPort();
    const capture = new BossReadOnlyNetworkCapture(debuggerPort, BOSS_ORIGIN);
    const apiUrl = `${BOSS_ORIGIN}/wapi/zpgeek/pc/recommend/job/list.json?_=1787492321000`;
    const jobId = "87e40b2a2dc71caf0HF-2Nm9FFA~";
    const securityId = "synthetic-private-security-id";
    debuggerPort.responseBody = JSON.stringify({
      code: 0,
      zpData: {
        jobList: [
          {
            brandName: "Synthetic Company",
            encryptJobId: jobId,
            jobName: "Synthetic Title",
            securityId,
            postDescription: "Synthetic description for jobs, not retained in the report.",
          },
        ],
      },
    });

    await capture.start();
    capture.navigate(BOSS_ORIGIN + "/web/geek/jobs");
    debuggerPort.emit("Fetch.requestPaused", {
      request: { method: "GET", url: apiUrl },
      requestId: "request-1",
    });
    debuggerPort.emit("Fetch.requestPaused", {
      request: { method: "GET", url: apiUrl },
      requestId: "request-1",
      responseHeaders: [{ name: "Content-Type", value: "application/json" }],
      responseStatusCode: 200,
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(capture.getLatestJobs()).toEqual([
      {
        company: "Synthetic Company",
        job_id: jobId,
        security_id: securityId,
        title: "Synthetic Title",
      },
    ]);
    expect(capture.getTelemetry()).toEqual({
      accepted_response_count: 1,
      allowed_request_count: 1,
      body_read_count: 1,
      parsed_response_count: 1,
      listed_description_count: 1,
      page_method_counts: {
        keyword: {get:0,post:0,options:0,other:0}, recommend: {get:1,post:0,options:0,other:0},
      },
      reason: "network_response_parsed",
    });
    expect(debuggerPort.commands).toContainEqual({
      method: "Fetch.continueRequest",
      params: { requestId: "request-1" },
    });
    capture.navigate(BOSS_ORIGIN + "/web/geek/jobs?query=Python");
    debuggerPort.emit("Fetch.requestPaused", {
      request: { method: "GET", url: apiUrl },
      requestId: "request-1",
      responseHeaders: [{ name: "Content-Type", value: "application/json" }],
      responseStatusCode: 200,
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(capture.getLatestJobs()).toEqual([]);
    expect(capture.getTelemetry().parsed_response_count).toBe(0);
    expect(capture.getTelemetry().listed_description_count).toBeNull();
    expect(capture.getTelemetry().page_method_counts.recommend.get).toBe(0);
    await capture.stop();
    expect(debuggerPort.attached).toBe(false);
  });

  it("reads only the current visible keyword POST response, without retaining detail access", async () => {
    const port = new FakeDebuggerPort();
    const cap = new BossReadOnlyNetworkCapture(port, BOSS_ORIGIN);
    await cap.start();
    const page = BOSS_ORIGIN + "/web/geek/jobs?query=";
    const url = BOSS_ORIGIN + "/wapi/zpgeek/search/joblist.json";
    const row = { encryptJobId: "public001", jobName: "Python", brandName: "Example", securityId: "must-not-be-retained" };
    port.responseBody = JSON.stringify({ code: 0, zpData: { jobList: [row] } });
    const send = (id: string, endpoint = url) => port.emit("Fetch.requestPaused", {
      requestId: id, request: { method: "POST", url: endpoint, get postData() { throw new Error("unexpected request-body access"); } },
    });
    const finish = (id: string) => port.emit("Fetch.requestPaused", {
      requestId: id, request: { method: "POST", url }, responseStatusCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "application/json" }],
    });
    cap.navigate(page + "Python");
    send("wrong", url + "?query=Rust");
    send("recommend", BOSS_ORIGIN + "/wapi/zpgeek/pc/recommend/job/list.json");
    expect(cap.getTelemetry().allowed_request_count).toBe(0);
    send("old"); cap.navigate(page + "Rust"); finish("old");
    await new Promise(resolve => setImmediate(resolve));
    expect(cap.getValidatedJobs()).toBeNull();
    cap.navigate(page + "Python"); send("current");
    send("recommend-late", BOSS_ORIGIN + "/wapi/zpgeek/pc/recommend/job/list.json");
    port.emit("Fetch.requestPaused", { requestId: "preflight", request: { method: "OPTIONS", url } });
    finish("current");
    await new Promise(resolve => setImmediate(resolve));
    port.emit("Fetch.requestPaused", { requestId: "other", request: { method: "OPTIONS", url } });
    expect(cap.getLatestJobs()).toEqual([{ job_id: "public001", title: "Python", company: "Example", list_only: true }]);
    expect(cap.getTelemetry().parsed_response_count).toBe(1);
    expect(cap.getTelemetry().listed_description_count).toBe(0);
    expect(port.commands.filter(x => x.method === "Fetch.getResponseBody")).toHaveLength(1);
    await cap.stop();
  });

  it("ignores a late request from a different city for the same keyword", async () => {
    const port = new FakeDebuggerPort();
    const capture = new BossReadOnlyNetworkCapture(port, BOSS_ORIGIN);
    await capture.start();
    capture.navigate(BOSS_ORIGIN + "/web/geek/jobs?query=Python&city=2");
    for (const city of ["1", "2"]) {
      port.emit("Fetch.requestPaused", {
        requestId: city,
        request: {
          method: "GET",
          url:
            BOSS_ORIGIN +
            "/wapi/zpgeek/search/joblist.json?query=Python&city=" +
            city,
        },
      });
    }
    expect(capture.getTelemetry().allowed_request_count).toBe(1);
    expect(port.commands).toContainEqual({
      method: "Fetch.continueRequest",
      params: { requestId: "1" },
    });
    expect(port.commands).toContainEqual({
      method: "Fetch.continueRequest",
      params: { requestId: "2", interceptResponse: true },
    });
    await capture.stop();
  });

  it("ignores disallowed methods and query parameters", async () => {
    const debuggerPort = new FakeDebuggerPort();
    const capture = new BossReadOnlyNetworkCapture(debuggerPort, BOSS_ORIGIN);
    await capture.start();
    capture.navigate(BOSS_ORIGIN + "/web/geek/jobs");

    for (const [requestId, method, suffix] of [
      ["request-1", "POST", "_=1787492321000"],
      ["preflight", "OPTIONS", ""],
      ["unknown-method", "HEAD", ""],
      ["request-2", "GET", "unexpected=private"],
    ] as const) {
      const url = `${BOSS_ORIGIN}/wapi/zpgeek/search/joblist.json?${suffix}`;
      debuggerPort.emit("Fetch.requestPaused", {
        request: { method, url },
        requestId,
      });
    }
    await new Promise((resolve) => setImmediate(resolve));

    expect(capture.getLatestJobs()).toEqual([]);
    expect(capture.getTelemetry()).toEqual({
      accepted_response_count: 0,
      allowed_request_count: 0,
      body_read_count: 0,
      parsed_response_count: 0,
      listed_description_count: null,
      page_method_counts: {
        keyword: {get:1,post:1,options:1,other:1}, recommend: {get:0,post:0,options:0,other:0},
      },
      reason: "network_url_outside_read_scope",
    });
    expect(
      debuggerPort.commands.filter(
        (command) => command.method === "Fetch.continueRequest",
      ),
    ).toHaveLength(4);
    expect(debuggerPort.commands.some(command => command.params?.interceptResponse === true || command.method === "Fetch.getResponseBody")).toBe(false);
    await capture.stop();
  });

  it("counts only exact same-origin detail resources already present on the search document", async () => {
    const origin = "http://127.0.0.1:12345";
    const dom = new JSDOM("<main class='job-list-container'></main>", { runScripts: "outside-only", url: origin+"/web/geek/jobs?query=Python" });
    Object.defineProperty(dom.window.performance, "getEntriesByType", { value: () => [
      { name: origin + "/wapi/zpgeek/job/detail.json?synthetic-secret=hidden" },
      { name: origin + "/wapi/zpgeek/job/detail.json.extra" },
      { name: "http://example.invalid/wapi/zpgeek/job/detail.json" },
      { name: ":invalid" },
    ] });
    const probe = await dom.window.eval(createBossReadOnlyValueProbeScript(origin)) as BossReadOnlyValueProbe;
    expect(probe.search?.api_page_detail_resource_count).toBe(1);
    expect(probe.search?.api_network_listed_description_count).toBeNull();
    expect(JSON.stringify(probe)).not.toContain("synthetic-secret");
    dom.window.close();
  });
});
