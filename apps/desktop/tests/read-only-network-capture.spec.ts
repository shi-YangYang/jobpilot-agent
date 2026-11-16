import { describe, expect, it } from "vitest";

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
          },
        ],
      },
    });

    await capture.start();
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
      reason: "network_response_parsed",
    });
    expect(debuggerPort.commands).toContainEqual({
      method: "Fetch.continueRequest",
      params: { requestId: "request-1" },
    });
    await capture.stop();
    expect(debuggerPort.attached).toBe(false);
  });

  it("ignores disallowed methods and query parameters", async () => {
    const debuggerPort = new FakeDebuggerPort();
    const capture = new BossReadOnlyNetworkCapture(debuggerPort, BOSS_ORIGIN);
    await capture.start();

    for (const [requestId, method, suffix] of [
      ["request-1", "POST", "_=1787492321000"],
      ["request-2", "GET", "unexpected=private"],
    ] as const) {
      const url = `${BOSS_ORIGIN}/wapi/zpgeek/search/joblist.json?${suffix}`;
      debuggerPort.emit("Fetch.requestPaused", {
        request: { method, url },
        requestId,
        responseHeaders: [
          { name: "content-type", value: "application/json; charset=utf-8" },
        ],
        responseStatusCode: 200,
      });
    }
    await new Promise((resolve) => setImmediate(resolve));

    expect(capture.getLatestJobs()).toEqual([]);
    expect(capture.getTelemetry()).toEqual({
      accepted_response_count: 0,
      allowed_request_count: 0,
      body_read_count: 0,
      parsed_response_count: 0,
      reason: "network_capture_listening",
    });
    expect(
      debuggerPort.commands.filter(
        (command) => command.method === "Fetch.continueRequest",
      ),
    ).toHaveLength(2);
    await capture.stop();
  });
});
