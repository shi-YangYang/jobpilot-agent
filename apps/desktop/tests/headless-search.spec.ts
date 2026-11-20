import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BackendClient } from "../src/backend-client";
import { HeadlessSearchWorker } from "../src/headless-search";
import {
  scopedBossCookies,
  type BossSessionCookie,
} from "../src/connectors/boss/headless-browser";
import type { ActionCommand, ConnectorState } from "../src/contracts";
import { BossFixtureServer } from "./fixture-server";

export function closedWindowTick(
  backend: BackendClient,
  worker: HeadlessSearchWorker,
  source = path.resolve("src/main.ts"),
): () => Promise<void> {
  const ast = ts.createSourceFile(
    source,
    readFileSync(source, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const names = [
    "goalSearchTick",
    "pollHeadlessSearch",
    "bindSearchWindow",
    "assertSearchCurrent",
  ];
  const declarations = ast.statements.filter(
    (n) => ts.isFunctionDeclaration(n) && n.name && names.includes(n.name.text),
  );
  const context = {
    client: backend,
    headlessSearchWorker: worker,
    bossWindow: null,
    connector: null,
    stopped: true,
    listCaptureEnabled: false,
    isQuitting: false,
    desktopState: { get: () => ({ emergencyStopped: false }) },
    run: undefined as (() => Promise<void>) | undefined,
  };
  vm.runInNewContext(
    ts.transpileModule(declarations.map((n) => n.getText(ast)).join("\n"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText + ";this.run = goalSearchTick;",
    context,
  );
  return context.run!;
}

describe("closed BOSS workspace headless jobs", () => {
  const site = new BossFixtureServer({ headlessReadOnly: true });
  const queue: ActionCommand[] = [];
  const results: Array<{ status: string; result_code: string }> = [];
  const events: Array<{
    event_type: string;
    payload: { jd_text?: string; title?: string };
  }> = [];
  const states: ConnectorState[] = [];
  let claims = 0;
  let loginCookies: BossSessionCookie[] = [
    { name: "synthetic_login", value: "yes", domain: "127.0.0.1", path: "/" },
  ];
  let cookieSaves = 0;
  let origin = "";
  let emergency = false;
  const backendServer = http.createServer(async (request, response) => {
    let input = "";
    for await (const chunk of request) input += String(chunk);
    const url = new URL(request.url || "/", origin);
    let output: unknown = {};
    if (url.pathname === "/api/companion/readiness")
      output = {
        configured: true,
        enabled: false,
        emergency_stopped: emergency,
      };
    else if (url.pathname === "/api/companion/commands/claim") {
      expect(url.searchParams.get("goal_search_only")).toBe("true");
      claims++;
      output = queue.shift() || null;
    } else if (url.pathname.endsWith("/result"))
      results.push(JSON.parse(input));
    else if (url.pathname === "/api/companion/events")
      events.push(JSON.parse(input));
    else {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(output));
  });
  let backend: BackendClient;
  let worker: HeadlessSearchWorker;
  let tick: () => Promise<void>;
  const command = (id: string): ActionCommand => ({
    id,
    kind: "open_search",
    status: "dispatched",
    trigger_source: "goal",
    payload: {
      target_external_id: "",
      keywords: ["Python"],
      city: null,
      limit: 2,
    },
  });
  beforeAll(async () => {
    await site.start();
    await new Promise<void>((resolve) =>
      backendServer.listen(0, "127.0.0.1", resolve),
    );
    const addr = backendServer.address();
    if (!addr || typeof addr === "string")
      throw new Error("fixture_address_missing");
    origin = `http://127.0.0.1:${addr.port}`;
    backend = new BackendClient(origin, "synthetic-device", {
      getRefreshToken: () => null,
      setRefreshToken: () => undefined,
      clear: () => undefined,
    });
    backend.acceptProvisioned({
      access_token: "synthetic-access",
      refresh_token: "synthetic-refresh",
      expires_in: 3600,
    });
    worker = new HeadlessSearchWorker({
      origin: site.origin,
      minimumTaskIntervalMs: 0,
      readCookies: async () => loginCookies.map((cookie) => ({ ...cookie })),
      saveCookies: async (cookies, assertCurrent) => {
        assertCurrent();
        loginCookies = cookies.map((cookie) => ({ ...cookie }));
        cookieSaves++;
      },
      onState: (state) => {
        states.push(state);
      },
    });
    tick = closedWindowTick(backend, worker);
  });
  afterAll(async () => {
    await worker.cancel();
    await site.close();
    await new Promise<void>((resolve) => backendServer.close(() => resolve()));
  });

  it("uses the actual main poll -> BackendClient claim -> Chromium rendered JD -> BackendClient event, with no BOSS window", async () => {
    queue.push(command("synthetic-search-1"));
    await tick();
    expect(results).toEqual([
      {
        status: "succeeded",
        result_code: "bounded_search_completed",
        search_read: {
          visible_job_count: 2,
          protocol_job_count: 2,
          indexed_job_count: 2,
        },
      },
    ]);
    expect(events).toHaveLength(2);
    expect(
      events.every(
        (e) =>
          e.event_type === "job_discovered" &&
          e.payload.jd_text!.includes("Python") &&
          e.payload.title!.endsWith("R1"),
      ),
    ).toBe(true);
    expect(site.flowSnapshot()).toMatchObject({
      detailLoads: 2,
      contactOpens: 0,
      conversationLoads: 0,
    });
    expect(site.sendAttempts()).toHaveLength(0);
    expect(
      site
        .headlessSnapshot()
        .browserUserAgents.every((agent) => agent.includes("HeadlessChrome")),
    ).toBe(true);
  }, 45_000);

  it("the same keyword returns this task's changed list and full JD, not prior data", async () => {
    site.setHeadlessRevision(2);
    queue.push(command("synthetic-search-2"));
    await tick();
    expect(results.at(-1)?.status).toBe("succeeded");
    expect(events).toHaveLength(4);
    expect(
      events
        .slice(-2)
        .every(
          (e) =>
            e.payload.title!.endsWith("R2") &&
            e.payload.jd_text!.includes("R2"),
        ),
    ).toBe(true);
    expect(site.headlessSnapshot().keywordRequests).toBe(2);
    expect(cookieSaves).toBe(2);
    expect(
      loginCookies.find((cookie) => cookie.name === "synthetic_rotation")
        ?.value,
    ).toBe("R2");
  }, 45_000);

  it("verification stops and latches further claims until explicit login reopening", async () => {
    site.setHeadlessGate("captcha");
    queue.push(command("synthetic-search-challenge"));
    await tick();
    expect(results.at(-1)?.result_code).toBe(
      "connector_fail_closed:captcha_visible",
    );
    const stoppedClaims = claims;
    site.setHeadlessGate("ready");
    queue.push(command("synthetic-search-after-reopen"));
    await tick();
    expect(claims).toBe(stoppedClaims);
    expect(queue).toHaveLength(1);
    await worker.reopenLogin();
    await tick();
    expect(queue).toHaveLength(0);
    expect(results.at(-1)?.status).toBe("succeeded");
    expect(site.sendAttempts()).toHaveLength(0);
  }, 45_000);

  it("missing login fails closed; emergency stop does not even claim", async () => {
    emergency = true;
    const oldClaims = claims;
    await tick();
    expect(claims).toBe(oldClaims);
    emergency = false;
    site.setHeadlessGate("login");
    queue.push(command("synthetic-search-login"));
    await tick();
    expect(results.at(-1)?.result_code).toBe(
      "connector_fail_closed:manual_login_required",
    );
    expect(states.at(-1)).toBe("login_required");
    const loginClaims = claims;
    site.setHeadlessGate("ready");
    await tick();
    expect(claims).toBe(loginClaims);
  }, 45_000);

  it("cancelling an in-flight cookie read cannot start a browser or repopulate the session", async () => {
    let release!: (cookies: BossSessionCookie[]) => void;
    let started!: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    let saves = 0;
    const isolated = new HeadlessSearchWorker({
      origin: site.origin,
      minimumTaskIntervalMs: 0,
      readCookies: () => {
        started();
        return new Promise((resolve) => {
          release = resolve;
        });
      },
      saveCookies: async () => {
        saves++;
      },
      onState: () => undefined,
    });
    queue.push(command("synthetic-search-revoked"));
    const before = site.flowSnapshot();
    const pending = isolated.poll(backend, () => true);
    await reading;
    const cancelled = isolated.cancel();
    release([{ name: "synthetic_login", value: "yes", domain: "127.0.0.1" }]);
    await Promise.all([pending, cancelled]);
    expect(results.at(-1)?.result_code).toBe(
      "connector_fail_closed:search_window_revoked",
    );
    expect(site.flowSnapshot()).toEqual(before);
    expect(saves).toBe(0);
  });

  it("copies only the dedicated BOSS cookie scope without widening its attributes", () => {
    const cookies = scopedBossCookies(
      [
        {
          name: "synthetic",
          value: "a",
          domain: ".zhipin.com",
          secure: true,
          httpOnly: true,
          sameSite: "strict",
        },
        { name: "unrelated", value: "b", domain: ".example.com" },
        { name: "wide", value: "c", domain: ".com" },
        {
          name: "expired",
          value: "d",
          domain: "www.zhipin.com",
          expirationDate: 1,
        },
      ],
      "https://www.zhipin.com",
    );
    expect(cookies).toEqual([
      {
        name: "synthetic",
        value: "a",
        domain: ".zhipin.com",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);
  });
});
