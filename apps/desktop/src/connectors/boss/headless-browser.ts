import { existsSync } from "node:fs";
import path from "node:path";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright-core";
import { BossConnector, type WebContentsPort } from "./connector";
import {
  BossReadOnlyNetworkCapture,
  type BossReadOnlyDebuggerPort,
} from "./read-only-network-capture";
import type { DiscoveredJob, JobDetail } from "../../contracts";
import type { PublishedJobDocument } from "../connector";
import { BOSS_ORIGIN, runtimeVisibleFunction, selectors } from "./selectors";
import { validatePublishedJobBody } from "./published-job-document";

const MAX_JOBS_PER_TASK = 15;
const DETAIL_READ_INTERVAL_MS = 4_000;

/** Only the dedicated JobPilot session supplies these values, in memory. */
export interface BossSessionCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  expirationDate?: number;
  sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
}

export function scopedBossCookies(
  cookies: BossSessionCookie[],
  origin: string,
): Array<Parameters<BrowserContext["addCookies"]>[0][number]> {
  const host = new URL(origin).hostname;
  const domains = new Set(
    host === "www.zhipin.com" ? [host, "zhipin.com"] : [host],
  );
  return cookies
    .filter((cookie) => {
      const domain = cookie.domain?.replace(/^\./u, "");
      return (
        !!domain &&
        domains.has(domain) &&
        !!cookie.name &&
        (!cookie.expirationDate || cookie.expirationDate > Date.now() / 1000) &&
        (!cookie.path || cookie.path.startsWith("/"))
      );
    })
    .map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain!,
      path: cookie.path || "/",
      secure: cookie.secure ?? false,
      httpOnly: cookie.httpOnly ?? false,
      ...(cookie.expirationDate ? { expires: cookie.expirationDate } : {}),
      ...(cookie.sameSite === "lax"
        ? { sameSite: "Lax" as const }
        : cookie.sameSite === "strict"
          ? { sameSite: "Strict" as const }
          : cookie.sameSite === "no_restriction"
            ? { sameSite: "None" as const }
            : {}),
    }));
}

export function headlessBrowserExecutable(): string {
  const installed =
    process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ]
      : process.platform === "win32"
        ? [
            process.env["PROGRAMFILES"],
            process.env["PROGRAMFILES(X86)"],
            process.env["LOCALAPPDATA"],
          ]
            .filter((value): value is string => !!value)
            .flatMap((root) => [
              path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
              path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
            ])
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
          ];
  // playwright-core never downloads a browser at application startup.
  const executable = [...installed, chromium.executablePath()].find(
    (candidate) => existsSync(candidate),
  );
  if (!executable) throw new Error("headless_browser_missing");
  return executable;
}

type MessageListener = Parameters<BossReadOnlyDebuggerPort["on"]>[1];

class PageDebugger implements BossReadOnlyDebuggerPort {
  private readonly listeners = new Set<MessageListener>();
  private attached = true;
  constructor(private readonly session: CDPSession) {
    session.on("Fetch.requestPaused", (params) => {
      for (const listener of this.listeners)
        listener(undefined, "Fetch.requestPaused", params);
    });
  }
  attach(): void {
    this.attached = true;
  }
  isAttached(): boolean {
    return this.attached;
  }
  detach(): void {
    this.attached = false;
    void this.session.detach().catch(() => undefined);
  }
  on(_event: "message", listener: MessageListener): this {
    this.listeners.add(listener);
    return this;
  }
  off(_event: "message", listener: MessageListener): this {
    this.listeners.delete(listener);
    return this;
  }
  sendCommand(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<unknown> {
    const port = this.session as unknown as {
      send(method: string, params?: Record<string, unknown>): Promise<unknown>;
    };
    return port.send(method, params);
  }
}

class HeadlessPagePort implements WebContentsPort {
  readonly debugger: PageDebugger;
  constructor(
    readonly page: Page,
    debugPort: PageDebugger,
    private readonly origin: string,
  ) {
    this.debugger = debugPort;
  }
  getURL(): string {
    return this.page.url();
  }
  async loadURL(value: string): Promise<void> {
    const url = new URL(value);
    if (url.origin !== this.origin || url.username || url.password)
      throw new Error("headless_navigation_not_allowed");
    await this.page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
  }
  stop(): void {
    void this.debugger.sendCommand("Page.stopLoading").catch(() => undefined);
  }
  executeJavaScript<T>(code: string): Promise<T> {
    return this.page.evaluate(code) as Promise<T>;
  }
}

/** New browser/context per task: no cached jobs, HTTP cache, HAR or storage export. */
export class HeadlessBossBrowser {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private capture: BossReadOnlyNetworkCapture | null = null;
  private searchConnector: BossConnector | null = null;
  private detailConnector: BossConnector | null = null;
  private detailPort: HeadlessPagePort | null = null;
  private closing: Promise<void> | null = null;
  private revoked = false;
  private lastDetailAt = 0;
  private readonly taskJobs = new Map<string, DiscoveredJob>();

  constructor(private readonly origin: string) {}

  async open(
    cookies: BossSessionCookie[],
    assertCurrent: () => void,
  ): Promise<BossConnector> {
    assertCurrent();
    const scoped = scopedBossCookies(cookies, this.origin);
    if (!scoped.length) throw new Error("manual_login_required");
    let phase = "launch";
    let browser: Browser;
    try {
      browser = await chromium.launch({
        executablePath: headlessBrowserExecutable(),
        headless: true,
        chromiumSandbox: true,
      });
    } catch {
      throw new Error("headless_open_launch_failed");
    }
    if (this.revoked) {
      await browser.close();
      throw new Error("search_window_revoked");
    }
    this.browser = browser;
    try {
      this.assertAlive(assertCurrent);
      phase = "context";
      const context = await browser.newContext({
        serviceWorkers: "block",
        acceptDownloads: false,
      });
      this.context = context;
      this.assertAlive(assertCurrent);
      phase = "cookies";
      await context.addCookies(scoped);
      scoped.length = 0;
      this.assertAlive(assertCurrent);
      // Prevent site-created popup windows and cross-origin top-level redirects.
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (
          request.isNavigationRequest() &&
          request.frame() === request.frame().page().mainFrame()
        ) {
          const url = new URL(request.url());
          if (url.origin !== this.origin || url.username || url.password)
            return route.abort("blockedbyclient");
        }
        await route.continue();
      });
      phase = "page";
      const port = await this.pagePort(context);
      const capture = new BossReadOnlyNetworkCapture(
        port.debugger,
        this.origin,
      );
      this.capture = capture;
      port.page.on("framenavigated", (frame) => {
        if (frame === port.page.mainFrame())
          capture.navigate(frame.url(), true);
      });
      phase = "capture";
      await capture.start();
      const connector = this.makeConnector(port, context);
      this.searchConnector = connector;
      connector.setCapturedJobCandidatesProvider(() =>
        capture.getValidatedJobs(),
      );
      const scan = connector.scanVisibleResults.bind(connector);
      connector.scanVisibleResults = async (limit, onRead, current) => {
        const jobs = await scan(
          Math.min(limit, MAX_JOBS_PER_TASK),
          onRead,
          current,
        );
        this.taskJobs.clear();
        for (const job of jobs) this.taskJobs.set(job.external_id, { ...job });
        this.lastDetailAt = Date.now();
        return jobs;
      };
      // For headless jobs render the actual detail page, not the prior static-HTML path.
      connector.readPublishedJobDocument = (job, current) =>
        this.readRenderedDetail(job, current || assertCurrent);
      phase = "entry";
      await port.loadURL(new URL("/web/geek/jobs", this.origin).href);
      this.assertAlive(assertCurrent);
      // The entry page is itself an access boundary. Never navigate past a
      // login/challenge just because the following keyword URL might render.
      phase = "capability";
      let ready = false;
      for (let attempt = 0; attempt < 60; attempt++) {
        this.assertAlive(assertCurrent);
        let capability;
        try {
          capability = await connector.detectCapability(assertCurrent);
        } catch {
          // A top-level redirect can replace the renderer between URL commit
          // and the first script evaluation. Retry only this bounded probe;
          // any observed login/challenge state still stops immediately below.
          if (attempt === 59)
            throw new Error("headless_capability_unavailable");
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        if (
          ["captcha", "risk_control", "login_required"].includes(
            capability.kind,
          )
        )
          throw new Error(`connector_fail_closed:${capability.reason}`);
        if (capability.kind === "search") {
          ready = true;
          break;
        }
        if (attempt < 59)
          await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!ready) throw new Error("headless_search_not_ready");
      this.assertAlive(assertCurrent);
      connector.resumeReadOnly();
      return connector;
    } catch (error) {
      await this.close();
      const raw = error instanceof Error ? error.message : "";
      const detail = raw.replace(/^connector_fail_closed:/u, "");
      if (/^[a-z0-9_.:-]{1,50}$/u.test(detail)) throw error;
      throw new Error(`headless_open_${phase}_failed`);
    }
  }

  private async pagePort(context: BrowserContext): Promise<HeadlessPagePort> {
    const page = await context.newPage();
    page.on("popup", (popup) => void popup.close().catch(() => undefined));
    const debug = new PageDebugger(await context.newCDPSession(page));
    await debug.sendCommand("Network.enable");
    await debug.sendCommand("Network.setCacheDisabled", {
      cacheDisabled: true,
    });
    await debug.sendCommand("Network.setBypassServiceWorker", { bypass: true });
    return new HeadlessPagePort(page, debug, this.origin);
  }

  private makeConnector(
    port: HeadlessPagePort,
    context: BrowserContext,
  ): BossConnector {
    return new BossConnector(
      port,
      {
        clearStorageData: () => context.clearCookies(),
        clearCache: async () => {
          await port.debugger.sendCommand("Network.clearBrowserCache");
        },
        clearAuthCache: async () => undefined,
      },
      () => {
        /* Headless execution never creates/shows an Electron window. */
      },
      this.origin,
    );
  }

  private assertAlive(assertCurrent: () => void): void {
    assertCurrent();
    if (this.revoked) throw new Error("search_window_revoked");
  }

  private async readRenderedDetail(
    job: DiscoveredJob,
    assertCurrent: () => void,
  ): Promise<PublishedJobDocument> {
    this.assertAlive(assertCurrent);
    const known = this.taskJobs.get(job.external_id);
    if (!known || JSON.stringify(known) !== JSON.stringify(job))
      throw new Error("public_search_record_unverified");
    const context = this.context;
    if (!context) throw new Error("headless_browser_closed");
    if (!this.detailPort) {
      this.detailPort = await this.pagePort(context);
      this.detailConnector = this.makeConnector(this.detailPort, context);
    }
    const connector = this.detailConnector!;
    // Serial human-scale reads, no parallel fanout and no retry of an access gate.
    const wait = Math.max(
      0,
      DETAIL_READ_INTERVAL_MS - (Date.now() - this.lastDetailAt),
    );
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    this.assertAlive(assertCurrent);
    this.lastDetailAt = Date.now();
    const canonical = new URL(job.source_url);
    if (canonical.origin !== BOSS_ORIGIN && canonical.origin !== this.origin)
      throw new Error("job_origin_not_allowed");
    await this.detailPort.loadURL(
      new URL(canonical.pathname, this.origin).href,
    );
    for (let attempt = 0; attempt < 60; attempt++) {
      this.assertAlive(assertCurrent);
      const capability = await connector.detectCapability(assertCurrent);
      if (
        ["captcha", "risk_control", "login_required"].includes(capability.kind)
      )
        throw new Error(`connector_fail_closed:${capability.reason}`);
      if (capability.kind === "detail") {
        connector.resumeReadOnly();
        const detail: JobDetail = await connector.readJobDetail(
          assertCurrent,
          job,
        );
        this.assertAlive(assertCurrent);
        const bodyState = await this.renderedBodyState(detail.jd_text);
        this.assertAlive(assertCurrent);
        if (bodyState.kind === "blocked")
          throw new Error("public_document_access_blocked");
        if (bodyState.kind === "incomplete") return bodyState;
        const body = validatePublishedJobBody(
          detail.jd_text,
          bodyState.collapsed,
        );
        return body.kind === "incomplete"
          ? body
          : { kind: "complete", detail: { ...detail, jd_text: body.text } };
      }
      if (attempt < 59)
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("headless_detail_not_ready");
  }

  private async renderedBodyState(
    text: string,
  ): Promise<
    | { kind: "blocked" }
    | { kind: "incomplete"; reason: "missing" | "ambiguous" }
    | { kind: "ready"; collapsed: boolean }
  > {
    if (!this.detailPort) throw new Error("headless_browser_closed");
    return this.detailPort.executeJavaScript(`(() => {
      const visible = ${runtimeVisibleFunction};
      const gate = ${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login].join(","))};
      if ([...document.querySelectorAll(gate)].some(visible)) return { kind: "blocked" };
      const norm = value => (value || "").replace(/\\s+/gu, " ").trim();
      const roots = [...new Set(${JSON.stringify(selectors.detailRoot)}.flatMap(selector => [...document.querySelectorAll(selector)]))].filter(visible);
      if (roots.length !== 1) return { kind: "incomplete", reason: roots.length ? "ambiguous" : "missing" };
      const root = roots[0];
      const bodies = [...root.querySelectorAll('[data-jobpilot="job-description"],.job-detail-section .job-sec-text,.job-sec .job-sec-text,.job-sec .text')]
        .filter(element => visible(element) && !element.closest('.job-detail-company,.company-info-box,.more-job-section,.look-job-list,.job-card-wrap') &&
          norm(element.innerText || element.textContent) === norm(${JSON.stringify(text)}));
      if (bodies.length !== 1) return { kind: "incomplete", reason: bodies.length ? "ambiguous" : "missing" };
      const body = bodies[0];
      const owner = body.closest('.detail-section-item,.job-detail-section,.job-sec') || body.parentElement;
      const expansion = [...owner.querySelectorAll('button,a,[role="button"]')].some(element =>
        visible(element) && /展开全文|查看全文|展开全部|查看完整|显示全文/u.test(norm(element.textContent)));
      const style = getComputedStyle(body);
      const clipped = /^(hidden|clip)$/u.test(style.overflowY) && body.scrollHeight > body.clientHeight + 1;
      return { kind: "ready", collapsed: expansion || clipped };
    })()`);
  }

  async sessionCookies(
    assertCurrent: () => void,
  ): Promise<BossSessionCookie[]> {
    this.assertAlive(assertCurrent);
    if (!this.context) throw new Error("headless_browser_closed");
    const values = await this.context.cookies();
    this.assertAlive(assertCurrent);
    return values
      .map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        ...(cookie.expires > 0 ? { expirationDate: cookie.expires } : {}),
        sameSite:
          cookie.sameSite === "Strict"
            ? ("strict" as const)
            : cookie.sameSite === "Lax"
              ? ("lax" as const)
              : ("no_restriction" as const),
      }))
      .filter(
        (cookie) => scopedBossCookies([cookie], this.origin).length === 1,
      );
  }

  close(): Promise<void> {
    this.revoked = true;
    this.searchConnector?.stop();
    this.detailConnector?.stop();
    if (!this.closing)
      this.closing = (async () => {
        try {
          await this.capture?.stop();
        } finally {
          const browser = this.browser;
          this.browser = null;
          this.context = null;
          this.taskJobs.clear();
          await browser?.close();
        }
      })();
    return this.closing;
  }
}
