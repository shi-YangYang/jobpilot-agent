import path from "node:path";
import { randomUUID } from "node:crypto";

import type {
  Capability,
  DiscoveredJob,
  JobDetail,
  SearchReadCounts,
  SearchTaskContract,
  VisibleMessage,
} from "../../contracts";
import type {
  ConversationContext,
  PublishedJobDocument,
  PublishedDocumentReason,
  RecruitingConnector,
  SendTextResult,
} from "../connector";
import {
  createBossProductionConversationReadScript,
  createBossProductionDetailReadScript,
  createBossProductionSearchReadScript,
  type BossProductionSearchRead,
} from "./production-read";
import { loadUrlUntilReady } from "./navigation";
import { createPublishedDocumentReadScript } from "./published-job-document";
import type { BossSearchCandidate } from "./read-only-job-index";
import {
  BOSS_ORIGIN,
  CONNECTOR_VERSION,
  runtimeVisibleFunction,
  selectors,
} from "./selectors";

export interface WebContentsPort {
  getURL(): string;
  loadURL(url: string): Promise<void>;
  stop?(): void;
  insertText?(text: string): Promise<void>;
  sendInputEvent?(
    event:
      | {
          type: "mouseMove" | "mouseDown" | "mouseUp";
          x: number;
          y: number;
          button?: "left";
          clickCount?: number;
        }
      | {
          type: "rawKeyDown" | "keyDown" | "keyUp" | "char";
          keyCode: string;
        },
  ): void;
  executeJavaScript<T>(code: string, userGesture?: boolean): Promise<T>;
  debugger: {
    isAttached(): boolean;
    attach(protocolVersion?: string): void;
    detach(): void;
    sendCommand(
      method: string,
      commandParams?: Record<string, unknown>,
    ): Promise<unknown>;
  };
}

export interface SessionPort {
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache(): Promise<void>;
}

export async function clearBossSessionData(
  partition: SessionPort,
): Promise<void> {
  await partition.clearStorageData();
  await partition.clearCache();
  await partition.clearAuthCache();
}

interface OutboundBaseline {
  baselineIds: string[];
  baselineExactCount: number;
  clicked: boolean;
  identityStable: boolean;
  nativeInput: boolean;
}

type OutboundConfirmation = "confirmed" | "visible" | "pending" | "unstable";

interface ConfirmationOptions {
  attempts: number;
  intervalMs: number;
}

interface BossCityResolution {
  code: string | null;
  count: number;
}

type ReadScriptEnvelope<T> =
  { ok: true; value: T } | { ok: false; error: string };

const defaultConfirmationOptions: ConfirmationOptions = {
  attempts: 12,
  intervalMs: 250,
};

export function directConversationThreadTarget(target: string): string | null {
  const value = target.trim();
  if (!value || /[/?#]/u.test(value)) return null;
  return value;
}

function capabilityScript(runtimeOrigin: string): string {
  return `(() => {
  const visible = ${runtimeVisibleFunction};
  const any = (items) => items.some((s) => [...document.querySelectorAll(s)].some(visible));
  const matches = (items) => [...new Set(items.flatMap((s) => [...document.querySelectorAll(s)]))].filter(visible);
  const origin = new URL(location.href).origin;
  if (origin !== ${JSON.stringify(runtimeOrigin)}) return { kind: 'unknown', connectorVersion: 'boss-web-v2026.08', reason: 'origin_not_allowed' };
  if (any(${JSON.stringify(selectors.captcha)})) return { kind: 'captcha', connectorVersion: 'boss-web-v2026.08', reason: 'captcha_visible' };
  if (any(${JSON.stringify(selectors.riskControl)})) return { kind: 'risk_control', connectorVersion: 'boss-web-v2026.08', reason: 'risk_control_visible' };
  if (any(${JSON.stringify(selectors.login)})) return { kind: 'login_required', connectorVersion: 'boss-web-v2026.08', reason: 'manual_login_required' };
  const rootEntries = [
    ['conversation', matches(${JSON.stringify(selectors.conversationRoot)})],
    ['detail', matches(${JSON.stringify(selectors.detailRoot)})],
    ['search', matches(${JSON.stringify(selectors.searchRoot)})],
  ];
  const pathname = new URL(location.href).pathname;
  const detailPath = /^\\/job_detail\\/[0-9A-Za-z_~-]{6,}\\.html$/u.test(pathname);
  const conversationSignals = ['[data-jobpilot="message"]', '.message-item', '[data-jobpilot="composer"]', '[contenteditable="true"]', 'textarea'];
  const actionableConversationRoots = rootEntries[0][1].filter((root) => conversationSignals.some((selector) => [...root.querySelectorAll(selector)].some(visible)));
  const detailConversationOpen = detailPath && actionableConversationRoots.length > 0;
  const expectedKind = pathname.includes('/web/geek/job')
    ? 'search'
    : detailConversationOpen
      ? 'conversation'
      : detailPath
        ? 'detail'
        : pathname.includes('/web/geek/chat') || pathname.includes('/web/chat')
          ? 'conversation'
          : null;
  if (expectedKind) {
    const elements = detailConversationOpen && expectedKind === 'conversation'
      ? actionableConversationRoots
      : rootEntries.find((entry) => entry[0] === expectedKind)[1];
    if (elements.length === 1) return { kind: expectedKind, connectorVersion: 'boss-web-v2026.08', reason: detailConversationOpen ? 'unique_conversation_overlay_root' : 'unique_' + expectedKind + '_root' };
    return { kind: 'unknown', connectorVersion: 'boss-web-v2026.08', reason: expectedKind + '_root_count:' + elements.length };
  }
  const roots = rootEntries.filter((entry) => entry[1].length > 0);
  if (roots.length > 1) return { kind: 'unknown', connectorVersion: 'boss-web-v2026.08', reason: 'actionable_root_ambiguous' };
  if (roots.length === 1) {
    const [kind, elements] = roots[0];
    if (elements.length === 1) return { kind, connectorVersion: 'boss-web-v2026.08', reason: 'unique_' + kind + '_root' };
    return { kind: 'unknown', connectorVersion: 'boss-web-v2026.08', reason: kind + '_root_count:' + elements.length };
  }
  return { kind: 'unknown', connectorVersion: 'boss-web-v2026.08', reason: 'unsupported_dom' };
})()`;
}

function cityCodeResolutionScript(
  runtimeOrigin: string,
  configuredCity: string,
): string {
  return `(() => {
  const current = new URL(location.href);
  if (current.origin !== ${JSON.stringify(runtimeOrigin)}) return { code: null, count: 0 };
  const visible = ${runtimeVisibleFunction};
  const label = (element) => [...element.childNodes].map(node =>
    node.nodeType === 3 ? node.textContent : (node.nodeType === 1 && visible(node) ? label(node) : '')
  ).join('').trim().replace(/市$/u, '');
  const expected = ${JSON.stringify(configuredCity)}.trim().replace(/市$/u, '');
  const codes = new Set();
  const add = (url) => {
    if (url.origin !== current.origin || url.username || url.password) return;
    const cityPage = url.pathname.match(/^\\/c(\\d{6,12})\\/?$/u);
    if (cityPage) {
      codes.add(cityPage[1]);
      return;
    }
    if (!/^\\/web\\/geek\\/jobs?\\/?$/u.test(url.pathname)) return;
    const values = url.searchParams.getAll('city');
    if (values.length === 1 && /^\\d{6,12}$/u.test(values[0])) codes.add(values[0]);
  };
  for (const link of document.querySelectorAll('a[href]')) {
    if (!visible(link) || label(link) !== expected) continue;
    try { add(new URL(link.href, current.href)); } catch { /* not a usable city link */ }
  }
  for (const selected of document.querySelectorAll('[aria-label="当前城市"], [aria-label="城市"] [aria-selected="true"], [aria-label="工作城市"] [aria-selected="true"]')) {
    if (visible(selected) && label(selected) === expected) add(current);
  }
  const filters = [...document.querySelectorAll('.page-jobs .filter-condition-inner .city-label')].filter(visible);
  if (filters.length === 1) {
    const selected = filters[0];
    const open = selected.getAttribute('aria-expanded') === 'true' ||
      [...selected.querySelectorAll('[role="listbox"],[role="menu"],[role="option"]')].some(visible);
    if (!open && label(selected) === expected) add(current);
  }
  const matches = [...codes];
  return { code: matches.length === 1 ? matches[0] : null, count: matches.length };
})()`;
}

export class BossConnector implements RecruitingConnector {
  private stopped = true;
  private writesEnabled = false;
  private requestedKeyword: string | null = null;
  private documentBatch: { page: string; cards: Map<string,DiscoveredJob>; attempted: Set<string> } | null = null;
  private cancelDocument: (() => void) | null = null;

  private capturedJobCandidates: () => BossSearchCandidate[] | null = () =>
    null;

  constructor(
    private readonly webContents: WebContentsPort,
    private readonly browserSession: SessionPort,
    private readonly showWindow: () => void,
    private readonly runtimeOrigin: string = BOSS_ORIGIN,
    private readonly confirmation: ConfirmationOptions = defaultConfirmationOptions,
  ) {}

  resume(): void {
    this.stopped = false;
    this.writesEnabled = true;
  }

  resumeReadOnly(): void {
    this.stopped = false;
    this.writesEnabled = false;
  }

  setCapturedJobCandidatesProvider(
    provider: () => BossSearchCandidate[] | null,
  ): void {
    this.capturedJobCandidates = provider;
  }

  async detectCapability(assertCurrent?: () => void): Promise<Capability> {
    const capability = await this.probeCapability();
    assertCurrent?.();
    if (
      ["captcha", "risk_control", "login_required", "unknown"].includes(
        capability.kind,
      )
    ) {
      this.stopped = true;
    }
    return capability;
  }

  private async probeCapability(): Promise<Capability> {
    const current = new URL(this.webContents.getURL());
    if (current.origin !== this.runtimeOrigin) {
      return {
        kind: "unknown",
        connectorVersion: CONNECTOR_VERSION,
        reason: "origin_not_allowed",
      };
    }
    const capability = await this.webContents.executeJavaScript<Capability>(
      capabilityScript(this.runtimeOrigin),
    );
    return capability;
  }

  private async waitForCapability(
    expected: ReadonlySet<Capability["kind"]>,
    attempts: number,
    intervalMs: number,
    assertCurrent?: () => void,
  ): Promise<Capability> {
    let last: Capability | null = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      assertCurrent?.();
      const capability = await this.probeCapability();
      assertCurrent?.();
      last = capability;
      if (expected.has(capability.kind)) return capability;
      if (
        ["captcha", "risk_control", "login_required"].includes(capability.kind)
      ) {
        this.stopped = true;
        throw new Error(`connector_fail_closed:${capability.reason}`);
      }
      if (attempt + 1 < attempts) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }
    this.stopped = true;
    throw new Error(
      `connector_fail_closed:${last?.reason ?? "capability_not_ready"}`,
    );
  }

  async openSearch(
    task: SearchTaskContract,
    assertCurrent?: () => void,
    readPublishedDocuments = false,
  ): Promise<void> {
    this.assertRunning();
    assertCurrent?.();
    this.clearDocumentBatch();
    this.requestedKeyword = readPublishedDocuments ? task.keywords.join(" ").trim() || null : null;
    const url = new URL("/web/geek/jobs", this.runtimeOrigin);
    if (task.keywords.length)
      url.searchParams.set("query", task.keywords.join(" "));
    const cityCode = await this.resolveCityCode(task.city);
    assertCurrent?.();
    if (cityCode) url.searchParams.set("city", cityCode);
    await this.webContents.loadURL(url.href);
    const capability = await this.waitForCapability(
      new Set(["search", "login_required"]),
      60,
      250,
      assertCurrent,
    );
    if (capability.kind !== "search" && capability.kind !== "login_required") {
      throw new Error(`connector_fail_closed:${capability.reason}`);
    }
  }

  private async resolveCityCode(
    configuredCity: string | null,
  ): Promise<string | null> {
    const city = configuredCity?.trim() ?? "";
    if (!city) return null;
    if (/^\d{6,12}$/u.test(city)) return city;
    if (new URL(this.webContents.getURL()).origin !== this.runtimeOrigin) {
      throw new Error("connector_fail_closed:city_lookup_origin_invalid");
    }
    let resolution: BossCityResolution;
    try {
      resolution = await this.webContents.executeJavaScript<BossCityResolution>(
        cityCodeResolutionScript(this.runtimeOrigin, city),
      );
    } catch {
      throw new Error("connector_fail_closed:city_lookup_unavailable");
    }
    if (
      resolution.count !== 1 ||
      !resolution.code ||
      !/^\d{6,12}$/u.test(resolution.code)
    ) {
      const reason =
        resolution.count > 1 ? "city_code_ambiguous" : "city_code_unresolved";
      throw new Error(`connector_fail_closed:${reason}`);
    }
    return resolution.code;
  }

  async scanVisibleResults(
    limit: number,
    onRead?: (counts: SearchReadCounts) => void,
    assertCurrent?: () => void,
  ): Promise<DiscoveredJob[]> {
    this.assertRunning();
    assertCurrent?.();
    const capability = await this.detectCapability(assertCurrent);
    if (capability.kind !== "search")
      throw new Error(`connector_fail_closed:${capability.reason}`);
    this.clearDocumentBatch();
    const page = this.webContents.getURL();
    const keyword = new URL(page).searchParams.get("query")?.trim();
    let captured = this.capturedJobCandidates();
    // A rendered list shell may be ready before the page's own search response.
    // Only wait on our local observer; never replay the search.
    if (this.requestedKeyword) {
      if (keyword !== this.requestedKeyword)
        throw new Error("public_search_scope_lost");
      for (let n = 0; captured === null && n < 30; n++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        this.assertRunning();
        assertCurrent?.();
        if (page !== this.webContents.getURL())
          throw new Error("public_search_scope_lost");
        captured = this.capturedJobCandidates();
      }
      if (captured === null) throw new Error("public_search_response_missing");
    }
    const result = await this.executeReadScript<BossProductionSearchRead>(
      createBossProductionSearchReadScript(this.runtimeOrigin, captured, limit),
      3,
      assertCurrent,
    );
    const { jobs, visible_job_count, protocol_job_count, indexed_job_count } =
      result;
    onRead?.({
      visible_job_count,
      protocol_job_count,
      indexed_job_count,
      ...(result.anonymous_skipped_count
        ? { anonymous_skipped_count: result.anonymous_skipped_count }
        : {}),
    });
    if (result.failure) throw new Error(result.failure);
    if (protocol_job_count !== null && indexed_job_count !== jobs.length)
      throw new Error("search_index_incomplete");
    const rows = jobs.map((job) => ({
      ...job,
      source_url: this.canonicalUrl(job.source_url),
    }));
    this.assertRunning();
    assertCurrent?.();
    if (page !== this.webContents.getURL())
      throw new Error("public_search_scope_lost");
    if (
      keyword &&
      captured &&
      rows.every((row) => this.matchesCaptured(row, captured))
    ) {
      const cards = new Map(jobs.map((row) => [row.external_id, { ...row }]));
      if (cards.size !== rows.length) throw new Error("public_card_not_unique");
      this.documentBatch = { page, cards, attempted: new Set() };
    }
    return rows;
  }

  private matchesCaptured(
    row: DiscoveredJob,
    captured: BossSearchCandidate[] | null,
  ): boolean {
    const norm = (s: string | null) => s?.trim().replace(/\s+/gu, " ");
    const matches = captured?.filter((c) => c.job_id === row.external_id);
    return (
      !!row.title &&
      !!row.company &&
      matches?.length === 1 &&
      norm(row.title) === norm(matches[0]!.title) &&
      norm(row.company) === norm(matches[0]!.company)
    );
  }

  private clearDocumentBatch(): void {
    this.cancelDocument?.();
    this.documentBatch = null;
  }

  async readPublishedJobDocument(
    job: DiscoveredJob,
    assertCurrent?: () => void,
  ): Promise<PublishedJobDocument> {
    const batch = this.documentBatch,
      card = batch?.cards.get(job.external_id);
    if (
      !batch ||
      !card ||
      this.canonicalUrl(card.source_url) !== job.source_url ||
      card.title !== job.title ||
      card.company !== job.company
    )
      throw new Error("public_search_record_unverified");
    const assertScope = () => {
      this.assertRunning();
      assertCurrent?.();
      if (
        this.documentBatch !== batch ||
        this.webContents.getURL() !== batch.page ||
        !this.matchesCaptured(card, this.capturedJobCandidates())
      )
        throw new Error("public_search_scope_lost");
    };
    assertScope();
    if (this.cancelDocument || batch.attempted.has(card.external_id))
      throw new Error("public_document_already_attempted");
    batch.attempted.add(card.external_id);
    const event = "jobpilot-stop-document-" + randomUUID();
    let cancellationSent = false;
    const cancel = () => {
      if (cancellationSent) return;
      cancellationSent = true;
      try {
        if (this.webContents.getURL() === batch.page) {
          void this.webContents
            .executeJavaScript(
              `document.dispatchEvent(new Event(${JSON.stringify(event)}))`,
            )
            .catch(() => {});
        }
      } catch {
        /* A destroyed renderer no longer has an in-flight document read. */
      }
    };
    this.cancelDocument = cancel;
    try {
      const result = await this.executeReadScript<
        | { kind: "complete"; text: string }
        | { kind: "incomplete"; reason: PublishedDocumentReason }
      >(
        createPublishedDocumentReadScript(batch.page, card, event),
        1,
        assertScope,
      );
      assertScope();
      if (
        result?.kind === "incomplete" &&
        [
          "identity",
          "missing",
          "ambiguous",
          "empty",
          "short",
          "truncated",
          "placeholder",
          "oversize",
        ].includes(result.reason)
      )
        return { kind: "incomplete", reason: result.reason };
      if (
        result?.kind !== "complete" ||
        typeof result.text !== "string" ||
        !result.text.trim() ||
        result.text.length > 20000
      )
        throw new Error("public_document_response_invalid");
      return {
        kind: "complete",
        detail: { ...card, source_url: job.source_url, jd_text: result.text },
      };
    } finally {
      if (this.cancelDocument === cancel) this.cancelDocument = null;
    }
  }

  async readJobDetail(
    assertCurrent?: () => void,
    card?: Pick<DiscoveredJob, "external_id" | "source_url" | "title" | "company">,
  ): Promise<JobDetail> {
    this.assertRunning();
    assertCurrent?.();
    const capability = await this.detectCapability(assertCurrent);
    if (capability.kind !== "detail")
      throw new Error(`connector_fail_closed:${capability.reason}`);
    const current = new URL(this.webContents.getURL());
    const jobId =
      current.pathname.match(
        /^\/job_detail\/([0-9A-Za-z_~-]{6,})\.html$/u,
      )?.[1] ?? null;
    const cardUrl = card ? this.runtimeUrl(card.source_url, "job_origin_not_allowed") : null;
    if (card && (!jobId || jobId !== card.external_id || cardUrl?.origin !== current.origin || cardUrl.pathname !== current.pathname)) {
      throw new Error("search_detail_identity_mismatch");
    }
    const visibleCard = card && cardUrl && card.title && card.company ? {
      id: card.external_id, path: cardUrl.pathname, title: card.title, company: card.company,
    } : null;
    const matches = jobId
      ? (this.capturedJobCandidates() ?? []).filter(
          (candidate) => candidate.job_id === jobId,
        )
      : [];
    if (matches.length > 1) throw new Error("detail_access_ambiguous");
    const access = matches[0]?.security_id
      ? {
          job_id: matches[0].job_id,
          security_id: matches[0].security_id,
          title: matches[0].title,
          company: matches[0].company,
        }
      : null;
    const detail = await this.executeReadScript<JobDetail>(
      createBossProductionDetailReadScript(this.runtimeOrigin, access, visibleCard),
      access ? 1 : 3,
      assertCurrent,
    );
    detail.source_url = this.canonicalUrl(detail.source_url);
    return detail;
  }

  async openJobDetail(
    target: string,
    assertCurrent?: () => void,
  ): Promise<void> {
    this.assertRunning();
    assertCurrent?.();
    const url = this.runtimeUrl(target, "job_origin_not_allowed");
    if (this.webContents.getURL() !== url.href)
      await this.webContents.loadURL(url.href);
    assertCurrent?.();
    const displayed = new URL(this.webContents.getURL());
    if (displayed.origin !== url.origin || displayed.pathname !== url.pathname)
      throw new Error("search_detail_identity_mismatch");
    const capability = await this.detectCapability(assertCurrent);
    if (capability.kind !== "detail") {
      throw new Error(`connector_fail_closed:${capability.reason}`);
    }
  }

  async openConversation(
    target: string,
    expected?: ConversationContext,
  ): Promise<ConversationContext> {
    this.assertWriteAllowed();
    const url = this.runtimeUrl(target, "conversation_origin_not_allowed");
    if (this.webContents.stop) {
      await loadUrlUntilReady(
        {
          loadURL: (next) => this.webContents.loadURL(next),
          stop: () => this.webContents.stop?.(),
        },
        url.href,
        async () => {
          try {
            return await this.webContents.executeJavaScript<boolean>(
              `document.readyState !== 'loading' && Boolean(document.body) && new URL(location.href).origin === ${JSON.stringify(this.runtimeOrigin)} && new URL(location.href).pathname === ${JSON.stringify(url.pathname)}`,
            );
          } catch {
            return false;
          }
        },
        15_000,
      );
    } else {
      await this.webContents.loadURL(url.href);
    }
    let capability = await this.waitForCapability(
      new Set(["detail", "conversation"]),
      60,
      250,
    );
    if (capability.kind === "detail") {
      const expectedJson = JSON.stringify(expected ?? null);
      const target = await this.executeReadScript<{
        fixtureClicked: boolean;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      }>(
        `(() => {
        const visible = ${runtimeVisibleFunction};
        const any = (items) => items.some((selector) => [...document.querySelectorAll(selector)].some(visible));
        const roots = [...new Set(${JSON.stringify(selectors.detailRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        if (any(${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}) || roots.length !== 1) throw new Error('detail_page_invalid');
        const expected = ${expectedJson};
        const pathJobId = new URL(location.href).pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
        const fixtureButtons = [...document.querySelectorAll('[data-jobpilot="contact"]')].filter(visible);
        const direct = [...document.querySelectorAll('.op-btn-chat')].filter(visible);
        const labelled = [...document.querySelectorAll('button,a')].filter((element) => visible(element) && /^(立即沟通|继续沟通)$/u.test((element.textContent || '').trim()));
        const buttons = fixtureButtons.length > 0 ? fixtureButtons : [...new Set([...direct, ...labelled])];
        if (buttons.length !== 1) throw new Error('contact_target_count:' + buttons.length);
        const button = buttons[0];
        if (button.disabled || button.getAttribute('aria-disabled') === 'true') throw new Error('contact_target_disabled');
        if (fixtureButtons.length === 1) {
          button.click();
          return { fixtureClicked: true };
        }
        if (!expected || pathJobId !== expected.external_thread_id || !expected.position_title) throw new Error('contact_mapping_invalid');
        const titleSelectors = ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name'];
        const titles = titleSelectors.map((selector) => [...document.querySelectorAll(selector)].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean)).find((matches) => matches.length > 0) || [];
        const expectedTitle = expected.position_title.replace(/\\s+/gu, '').trim();
        if (new Set(titles).size !== 1 || titles[0] !== expectedTitle) throw new Error('contact_position_identity_mismatch');
        const rect = button.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) throw new Error('contact_target_not_actionable');
        return { fixtureClicked: false, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      })()`,
      );
      if (!target.fixtureClicked) {
        if (
          !this.webContents.sendInputEvent ||
          target.x === undefined ||
          target.y === undefined ||
          target.width === undefined ||
          target.height === undefined
        ) {
          throw new Error("native_contact_click_unavailable");
        }
        this.nativeClick(
          target.x + target.width / 2,
          target.y + target.height / 2,
        );
      }
      let confirmed = false;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        if (this.stopped) throw new Error("connector_stopped_after_contact");
        capability = await this.probeCapability();
        if (capability.kind === "conversation") {
          confirmed = true;
          break;
        }
        if (
          ["captcha", "risk_control", "login_required"].includes(
            capability.kind,
          )
        ) {
          this.stopped = true;
          throw new Error(`connector_fail_closed:${capability.reason}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!confirmed) throw new Error("conversation_open_confirmation_timeout");
    }
    if (capability.kind !== "conversation") {
      throw new Error(`connector_fail_closed:${capability.reason}`);
    }
    const context = await this.readConversationContext(expected);
    if (!expected) {
      const expectedThread = directConversationThreadTarget(target);
      if (!expectedThread || context.external_thread_id !== expectedThread) {
        throw new Error("conversation_target_mismatch");
      }
    }
    return context;
  }

  async openExistingConversation(
    expected: ConversationContext,
  ): Promise<ConversationContext> {
    this.assertWriteAllowed();
    const url = new URL("/web/geek/chat", this.runtimeOrigin);
    if (this.webContents.stop) {
      await loadUrlUntilReady(
        {
          loadURL: (next) => this.webContents.loadURL(next),
          stop: () => this.webContents.stop?.(),
        },
        url.href,
        async () => {
          try {
            return await this.webContents.executeJavaScript<boolean>(
              `document.readyState !== 'loading' && Boolean(document.body) && new URL(location.href).origin === ${JSON.stringify(this.runtimeOrigin)} && (new URL(location.href).pathname.includes('/web/geek/chat') || new URL(location.href).pathname.includes('/web/chat'))`,
            );
          } catch {
            return false;
          }
        },
        15_000,
      );
    } else {
      await this.webContents.loadURL(url.href);
    }
    const capability = await this.waitForCapability(
      new Set(["conversation"]),
      60,
      250,
    );
    if (capability.kind !== "conversation")
      throw new Error(`connector_fail_closed:${capability.reason}`);
    try {
      return await this.readConversationContext(expected);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "conversation_position_identity_mismatch"
      ) {
        throw error;
      }
    }
    if (!expected.company_name?.trim())
      throw new Error("existing_conversation_company_required");
    const expectedJson = JSON.stringify(expected);
    const findTarget = (): Promise<{
      count: number;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    }> =>
      this.executeReadScript<{
        count: number;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      }>(
        `(() => {
        const visible = ${runtimeVisibleFunction};
        const expected = ${expectedJson};
        const normalize = (value) => (value || '').replace(/\\s+/gu, '').trim();
        const normalizeCompany = (value) => normalize(value).replace(/^公司名称/u, '');
        const expectedTitle = normalize(expected.position_title);
        const expectedCompany = normalizeCompany(expected.company_name);
        const expectedThread = normalize(expected.external_thread_id);
        const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        if (!expectedTitle || !expectedCompany || !expectedThread) throw new Error('existing_conversation_mapping_invalid');
        if (roots.length > 1) throw new Error('existing_conversation_target_root_count:' + roots.length);
        const current = new URL(location.href);
        if (roots.length === 0 && !(current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat'))) throw new Error('existing_conversation_target_path_invalid');
        const root = roots[0] || document.body;
        const titleNodes = [...root.querySelectorAll('*')].filter((element) => {
          if (!visible(element) || element.closest(${JSON.stringify(selectors.message)})) return false;
          const text = normalize(element.textContent);
          return text.includes(expectedTitle) && text.length <= expectedTitle.length + 30;
        });
        const candidates = [...new Set(titleNodes.map((titleNode) => {
          let current = titleNode;
          for (let depth = 0; current && current !== root && depth < 8; depth += 1, current = current.parentElement) {
            const text = normalizeCompany(current.textContent);
            const companyMatches = [current, ...current.querySelectorAll('*')].some((element) => {
              const value = normalizeCompany(element.textContent);
              return value.length >= 4 && (value.includes(expectedCompany) || expectedCompany.includes(value));
            });
            if (text.includes(expectedTitle) && companyMatches && text.length <= 600) return current;
          }
          return null;
        }).filter(Boolean))].filter((element) => {
          if (element.matches('button,a') || element.querySelector('button')) return false;
          const text = normalize(element.textContent);
          if (/(立即沟通|继续沟通)/u.test(text)) return false;
          if (element.closest(${JSON.stringify(selectors.message)}) || element.closest(${JSON.stringify(selectors.composer)})) return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }).map((element) => {
          const descendants = [element, ...element.querySelectorAll('*')];
          const idMatched = descendants.some((candidate) => {
            const href = candidate.getAttribute('href') || '';
            if (href.includes(expectedThread)) return true;
            return [...candidate.attributes].some((attribute) => attribute.name.startsWith('data-') && attribute.value === expectedThread);
          });
          return { element, idMatched };
        });
        const minimalCandidates = candidates.filter((candidate) => !candidates.some((other) => other.element !== candidate.element && candidate.element.contains(other.element)));
        const idMatches = minimalCandidates.filter((candidate) => candidate.idMatched);
        const selected = idMatches.length > 0 ? idMatches : minimalCandidates;
        if (selected.length !== 1) return { count: selected.length };
        const rect = selected[0].element.getBoundingClientRect();
        return { count: 1, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      })()`,
      );
    type ExistingConversationTarget = Awaited<ReturnType<typeof findTarget>>;
    const targetAfterRender = async (): Promise<ExistingConversationTarget> => {
      let last: ExistingConversationTarget = { count: 0 };
      for (let attempt = 0; attempt < 12; attempt += 1) {
        try {
          last = await findTarget();
          return last;
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== "conversation_page_invalid"
          ) {
            throw error;
          }
        }
        if (attempt + 1 < 12)
          await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return last;
    };
    let target = await targetAfterRender();
    if (target.count === 0) {
      if (!this.webContents.insertText)
        throw new Error("existing_conversation_search_unavailable");
      const applySearch = async (query: string): Promise<void> => {
        const prepared = await this.executeReadScript<{ count: number }>(
          `(() => {
            const visible = ${runtimeVisibleFunction};
            const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
            if (roots.length !== 1) throw new Error('existing_conversation_search_root_count:' + roots.length);
            const root = roots[0];
            const inputs = [...root.querySelectorAll('input,textarea,[contenteditable="true"]')].filter(visible).filter((element) => {
              if (element.matches(${JSON.stringify(selectors.composer)}) || element.closest(${JSON.stringify(selectors.composer)})) return false;
              const hint = [element.getAttribute('placeholder'), element.getAttribute('aria-label'), element.getAttribute('role'), element.getAttribute('type'), element.className].filter(Boolean).join('');
              return /搜索|search/u.test(hint) || element.getAttribute('type') === 'search';
            });
            if (inputs.length !== 1) return { count: inputs.length };
            const input = inputs[0];
            input.focus();
            if ('value' in input) {
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set || Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
              if (!setter) throw new Error('conversation_search_not_editable');
              setter.call(input, '');
            } else if (input.isContentEditable) {
              input.textContent = '';
            } else {
              throw new Error('conversation_search_not_editable');
            }
            input.dispatchEvent(new InputEvent('input', { bubbles: true, data: null, inputType: 'deleteContentBackward' }));
            return { count: 1 };
          })()`,
        );
        if (prepared.count !== 1)
          throw new Error(
            `existing_conversation_search_count:${String(prepared.count)}`,
          );
        this.showWindow();
        await this.webContents.insertText?.(query);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      };
      const companyQuery = expected.company_name
        .replace(/^公司名称/u, "")
        .trim();
      await applySearch(companyQuery);
      target = await targetAfterRender();
      if (target.count === 0 && expected.position_title?.trim()) {
        await applySearch(expected.position_title.trim());
        target = await targetAfterRender();
      }
    }
    if (
      target.count !== 1 ||
      target.x === undefined ||
      target.y === undefined ||
      target.width === undefined ||
      target.height === undefined
    ) {
      throw new Error(
        `existing_conversation_candidate_count:${String(target.count)}`,
      );
    }
    this.showWindow();
    this.nativeClick(target.x + target.width / 2, target.y + target.height / 2);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        return await this.readConversationContext(expected);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "conversation_position_identity_mismatch"
        ) {
          throw error;
        }
      }
      if (attempt + 1 < 20) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw new Error("existing_conversation_selection_timeout");
  }

  async inspectExistingConversationList(
    expected: ConversationContext,
  ): Promise<{
    titleTextCount: number;
    companyTextCount: number;
    searchInputCount: number;
    titleSignatures: Array<{
      tag: string;
      classTokens: string[];
      ancestorClassTokens: string[][];
    }>;
    searchInputSignatures: Array<{
      tag: string;
      classTokens: string[];
      type: string;
      role: string;
    }>;
  }> {
    this.assertWriteAllowed();
    const expectedJson = JSON.stringify(expected);
    return this.executeReadScript(
      `(() => {
        const visible = ${runtimeVisibleFunction};
        const expected = ${expectedJson};
        const normalize = (value) => (value || '').replace(/\\s+/gu, '').trim();
        const normalizeCompany = (value) => normalize(value).replace(/^公司名称/u, '');
        const expectedTitle = normalize(expected.position_title);
        const expectedCompany = normalizeCompany(expected.company_name);
        const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        if (roots.length !== 1) throw new Error('conversation_page_invalid');
        const root = roots[0];
        const elements = [...root.querySelectorAll('*')].filter(visible).filter((element) => !element.closest(${JSON.stringify(selectors.message)}));
        const titleElements = elements.filter((element) => {
          const value = normalize(element.textContent);
          return value.includes(expectedTitle) && value.length <= expectedTitle.length + 60;
        });
        const companyElements = elements.filter((element) => {
          const value = normalizeCompany(element.textContent);
          return value.length >= 4 && value.length <= expectedCompany.length + 40 && (value.includes(expectedCompany) || expectedCompany.includes(value));
        });
        const searchInputs = [...root.querySelectorAll('input,textarea,[contenteditable="true"]')].filter(visible).filter((element) => {
          if (element.matches(${JSON.stringify(selectors.composer)}) || element.closest(${JSON.stringify(selectors.composer)})) return false;
          const hint = [element.getAttribute('placeholder'), element.getAttribute('aria-label'), element.getAttribute('role'), element.getAttribute('type')].filter(Boolean).join('');
          return /搜索|search/u.test(hint) || element.getAttribute('type') === 'search';
        });
        return {
          titleTextCount: titleElements.length,
          companyTextCount: companyElements.length,
          searchInputCount: searchInputs.length,
          titleSignatures: titleElements.slice(0, 8).map((element) => {
            const ancestorClassTokens = [];
            let current = element.parentElement;
            for (let depth = 0; current && current !== root && depth < 5; depth += 1, current = current.parentElement) {
              ancestorClassTokens.push([...current.classList].filter((token) => /^[A-Za-z0-9_-]{1,80}$/u.test(token)));
            }
            return {
              tag: element.tagName.toLowerCase(),
              classTokens: [...element.classList].filter((token) => /^[A-Za-z0-9_-]{1,80}$/u.test(token)),
              ancestorClassTokens,
            };
          }),
          searchInputSignatures: searchInputs.slice(0, 5).map((element) => ({
            tag: element.tagName.toLowerCase(),
            classTokens: [...element.classList].filter((token) => /^[A-Za-z0-9_-]{1,80}$/u.test(token)),
            type: element.getAttribute('type') || '',
            role: element.getAttribute('role') || '',
          })),
        };
      })()`,
    );
  }

  async sendText(
    message: string,
    expected: ConversationContext,
  ): Promise<SendTextResult> {
    this.assertWriteAllowed();
    const capability = await this.detectCapability();
    if (capability.kind !== "conversation") {
      return { status: "failed", resultCode: `capability_${capability.kind}` };
    }
    const normalizedMessage = message.trim();
    if (!normalizedMessage || normalizedMessage.length > 2000) {
      return { status: "failed", resultCode: "message_length_invalid" };
    }
    const encoded = JSON.stringify(normalizedMessage);
    const expectedPosition = JSON.stringify(expected.position_id);
    const expectedThread = JSON.stringify(expected.external_thread_id);
    const expectedTitle = JSON.stringify(expected.position_title ?? "");
    let prepared: OutboundBaseline;
    let clickInitiated = false;
    try {
      prepared = await this.webContents.executeJavaScript<OutboundBaseline>(
        `(() => {
        const message = ${encoded};
        const expectedTitle = ${expectedTitle};
        const visible = ${runtimeVisibleFunction};
        const any = (items) => items.some((selector) => [...document.querySelectorAll(selector)].some(visible));
        const roots = () => [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        const blocked = () => any(${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])});
        const bodyOf = (element) => {
          if (element.matches('[data-jobpilot="message"]')) return element.textContent?.trim() || '';
          for (const selector of ${JSON.stringify(selectors.messageBody)}) {
            const body = [...element.querySelectorAll(selector)].find(visible)?.textContent?.trim() || '';
            if (body) return body;
          }
          return '';
        };
        const rootMatches = (root) => {
          const fixturePosition = root.getAttribute('data-position-id')?.trim() || '';
          const fixtureThread = root.getAttribute('data-thread-id')?.trim() || '';
          if (fixturePosition || fixtureThread) return fixturePosition === ${expectedPosition} && fixtureThread === ${expectedThread};
          const current = new URL(location.href);
          const pathJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
          const titleSelectors = ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name'];
          const titles = titleSelectors.map((selector) => [...document.querySelectorAll(selector)].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean)).find((matches) => matches.length > 0) || [];
          const visiblePositions = [...root.querySelectorAll('.position-name,.position-content .name')].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean);
          const normalizedExpected = expectedTitle.replace(/\\s+/gu, '').trim();
          if (pathJobId) return Boolean(normalizedExpected) && pathJobId === ${expectedThread} && new Set(titles).size === 1 && titles[0] === normalizedExpected;
          if (current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat')) return Boolean(normalizedExpected) && new Set(visiblePositions).size === 1 && visiblePositions[0] === normalizedExpected;
          return false;
        };
        if (!message || blocked() || roots().length !== 1 || !rootMatches(roots()[0])) throw new Error('conversation_page_invalid');
        const composer = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
        const buttons = [...document.querySelectorAll(${JSON.stringify(selectors.sendButton)})].filter(visible);
        if (composer.length !== 1 || buttons.length !== 1) throw new Error('target_count_invalid:' + composer.length + ':' + buttons.length);
        const button = buttons[0];
        const input = composer[0];
        const previous = 'value' in input ? input.value : input.textContent;
        const root = roots()[0];
        const outbound = [...root.querySelectorAll(${JSON.stringify(selectors.message)})].filter((element) => {
          if (!visible(element)) return false;
          const fixtureDirection = element.getAttribute('data-direction') || '';
          return fixtureDirection === 'outbound' || (!fixtureDirection && (element.matches('.item-myself,.right') || Boolean(element.closest('.item-myself,.right'))));
        });
        const fixtureMode = Boolean(root.getAttribute('data-position-id') && root.getAttribute('data-thread-id'));
        const rawBaselineIds = outbound.map((element) => element.getAttribute('data-external-id')?.trim() || element.getAttribute('data-mid')?.trim() || '');
        const baselineExactCount = outbound.filter((element) => {
          return bodyOf(element) === message;
        }).length;
        if (fixtureMode && rawBaselineIds.some((id) => !id)) {
          return { clicked: false, baselineIds: [], baselineExactCount, identityStable: false, nativeInput: false };
        }
        const baselineIds = rawBaselineIds.filter(Boolean);
        if (fixtureMode) {
          if ('value' in input) input.value = message;
          else if (input.isContentEditable) input.textContent = message;
          else throw new Error('composer_not_editable');
          input.dispatchEvent(new InputEvent('input', { bubbles: true, data: message }));
          const current = 'value' in input ? input.value : input.textContent;
          if (blocked() || roots().length !== 1 || !rootMatches(roots()[0]) || current?.trim() !== message || button.disabled || button.getAttribute('aria-disabled') === 'true') {
            if ('value' in input) input.value = previous ?? '';
            else input.textContent = previous;
            throw new Error('send_target_changed');
          }
          button.click();
          return { clicked: true, baselineIds, baselineExactCount, identityStable: true, nativeInput: false };
        }
        if (!input.isContentEditable && input.getAttribute('contenteditable') !== 'true' && !('value' in input)) throw new Error('composer_not_editable');
        input.focus();
        if ('value' in input) input.value = '';
        else input.textContent = '';
        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: null, inputType: 'deleteContentBackward' }));
        return { clicked: false, baselineIds, baselineExactCount, identityStable: true, nativeInput: true };
      })()`,
        true,
      );
      if (prepared.nativeInput) {
        if (!this.webContents.insertText) {
          return { status: "failed", resultCode: "native_send_unavailable" };
        }
        this.showWindow();
        await this.webContents.insertText(normalizedMessage);
        let componentReady = false;
        for (let attempt = 0; attempt < 20; attempt += 1) {
          componentReady = await this.webContents
            .executeJavaScript<boolean>(`(() => {
            const message = ${encoded};
            const visible = ${runtimeVisibleFunction};
            const composers = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
            if (composers.length !== 1) return false;
            const components = new Set();
            for (let element = composers[0], depth = 0; element && depth < 12; element = element.parentElement, depth += 1) {
              if (element.__vue__) components.add(element.__vue__);
            }
            for (const initial of [...components]) {
              for (let component = initial, depth = 0; component && depth < 10; component = component.$parent, depth += 1) components.add(component);
            }
            const editors = [...components].filter((component) => (component.$options?.name || component.$options?._componentTag) === 'Editor' && typeof component.getInputText === 'function');
            if (editors.length !== 1 || editors[0].getInputText() !== message) return false;
            if (editors[0].enableSubmit !== true && typeof editors[0]._observerCallbackImpl === 'function') editors[0]._observerCallbackImpl();
            return editors[0].enableSubmit === true && editors[0].getInputText() === message;
          })()`);
          if (componentReady) break;
          if (attempt + 1 < 20)
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        if (!componentReady) {
          return { status: "failed", resultCode: "send_component_not_ready" };
        }
        clickInitiated = true;
        const clicked = await this.webContents
          .executeJavaScript<boolean>(`(() => {
          const message = ${encoded};
          const visible = ${runtimeVisibleFunction};
          const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
          const composer = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
          const buttons = [...document.querySelectorAll(${JSON.stringify(selectors.sendButton)})].filter(visible);
          if (roots.length !== 1 || composer.length !== 1 || buttons.length !== 1) throw new Error('send_target_changed');
          const input = composer[0];
          const current = 'value' in input ? input.value : input.textContent;
          const button = buttons[0];
          if (current?.trim() !== message || button.disabled || button.getAttribute('aria-disabled') === 'true') throw new Error('send_target_changed');
          const rect = button.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) throw new Error('send_target_not_actionable');
          input.focus();
          if (document.activeElement !== input) throw new Error('composer_focus_failed');
          const components = new Set();
          for (let element = input, depth = 0; element && depth < 12; element = element.parentElement, depth += 1) {
            if (element.__vue__) components.add(element.__vue__);
          }
          for (const initial of [...components]) {
            for (let component = initial, depth = 0; component && depth < 10; component = component.$parent, depth += 1) components.add(component);
          }
          const editors = [...components].filter((component) => (component.$options?.name || component.$options?._componentTag) === 'Editor' && typeof component.getInputText === 'function');
          if (editors.length !== 1 || editors[0].getInputText() !== message) throw new Error('send_component_not_ready');
          if (editors[0].enableSubmit !== true && typeof editors[0]._observerCallbackImpl === 'function') editors[0]._observerCallbackImpl();
          if (editors[0].enableSubmit !== true || editors[0].getInputText() !== message) throw new Error('send_component_not_ready');
          button.click();
          return true;
        })()`);
        if (!clicked) throw new Error("send_button_click_failed");
        prepared.clicked = true;
      } else {
        clickInitiated = prepared.clicked;
      }
    } catch {
      return clickInitiated
        ? { status: "unknown", resultCode: "send_result_unknown" }
        : { status: "failed", resultCode: "send_not_started" };
    }
    if (!prepared.identityStable) {
      return { status: "unknown", resultCode: "message_identity_unstable" };
    }
    if (!prepared.clicked)
      return { status: "failed", resultCode: "send_not_started" };
    const encodedBaseline = JSON.stringify(prepared.baselineIds);
    const baselineExactCount = prepared.baselineExactCount;
    for (let attempt = 0; attempt < this.confirmation.attempts; attempt += 1) {
      if (this.stopped)
        return { status: "unknown", resultCode: "stopped_after_click" };
      const confirmed = await this.webContents
        .executeJavaScript<OutboundConfirmation>(`(() => {
        const message = ${encoded};
        const baseline = new Set(${encodedBaseline});
        const expectedTitle = ${expectedTitle};
        const visible = ${runtimeVisibleFunction};
        const bodyOf = (element) => {
          if (element.matches('[data-jobpilot="message"]')) return element.textContent?.trim() || '';
          for (const selector of ${JSON.stringify(selectors.messageBody)}) {
            const body = [...element.querySelectorAll(selector)].find(visible)?.textContent?.trim() || '';
            if (body) return body;
          }
          return '';
        };
        const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        if (roots.length !== 1) return 'unstable';
        const root = roots[0];
        const fixturePosition = root.getAttribute('data-position-id')?.trim() || '';
        const fixtureThread = root.getAttribute('data-thread-id')?.trim() || '';
        if (fixturePosition || fixtureThread) {
          if (fixturePosition !== ${expectedPosition} || fixtureThread !== ${expectedThread}) return 'unstable';
        } else {
          const current = new URL(location.href);
          const pathJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
          const titleSelectors = ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name'];
          const titles = titleSelectors.map((selector) => [...document.querySelectorAll(selector)].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean)).find((matches) => matches.length > 0) || [];
          const visiblePositions = [...root.querySelectorAll('.position-name,.position-content .name')].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean);
          const normalizedExpected = expectedTitle.replace(/\\s+/gu, '').trim();
          const detailMatches = Boolean(pathJobId) && pathJobId === ${expectedThread} && new Set(titles).size === 1 && titles[0] === normalizedExpected;
          const conversationMatches = (current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat')) && new Set(visiblePositions).size === 1 && visiblePositions[0] === normalizedExpected;
          if (!normalizedExpected || (!detailMatches && !conversationMatches)) return 'unstable';
        }
        const outbound = [...root.querySelectorAll(${JSON.stringify(selectors.message)})].filter((element) => {
          if (!visible(element)) return false;
          const fixtureDirection = element.getAttribute('data-direction') || '';
          return fixtureDirection === 'outbound' || (!fixtureDirection && (element.matches('.item-myself,.right') || Boolean(element.closest('.item-myself,.right'))));
        });
        const rawEntries = outbound.map((element) => ({
          id: element.getAttribute('data-external-id')?.trim() || element.getAttribute('data-mid')?.trim() || '',
          body: bodyOf(element)
        }));
        if (fixturePosition && rawEntries.some((entry) => !entry.id)) return 'unstable';
        const entries = rawEntries.filter((entry) => entry.id);
        const newIds = [...new Set(entries.map((entry) => entry.id).filter((id) => !baseline.has(id)))];
        if (newIds.length === 0) {
          if (!fixturePosition) {
            const exactCount = rawEntries.filter((entry) => entry.body === message).length;
            const composers = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
            const composerText = composers.length === 1 ? ('value' in composers[0] ? composers[0].value : composers[0].textContent) : null;
            if (exactCount > ${String(baselineExactCount + 1)}) return 'unstable';
            if (exactCount === ${String(baselineExactCount + 1)} && !composerText?.trim()) return 'visible';
          }
          return 'pending';
        }
        if (newIds.length !== 1) return 'unstable';
        const newEntries = entries.filter((entry) => entry.id === newIds[0]);
        return newEntries.length > 0 && newEntries.every((entry) => entry.body === message) ? 'confirmed' : 'unstable';
      })()`);
      if (confirmed === "confirmed")
        return { status: "succeeded", resultCode: "message_visible" };
      if (confirmed === "visible") {
        try {
          await this.openExistingConversation(expected);
          const evidence = await this.inspectOutboundTextEvidence(
            expected,
            normalizedMessage,
          );
          return evidence.exactMatchCount === baselineExactCount + 1
            ? { status: "succeeded", resultCode: "message_persisted" }
            : { status: "unknown", resultCode: "message_identity_unstable" };
        } catch {
          return { status: "unknown", resultCode: "persistence_check_failed" };
        }
      }
      if (confirmed === "unstable")
        return { status: "unknown", resultCode: "message_identity_unstable" };
      if (attempt + 1 < this.confirmation.attempts) {
        await new Promise((resolve) =>
          setTimeout(resolve, this.confirmation.intervalMs),
        );
      }
    }
    return { status: "unknown", resultCode: "confirmation_timeout" };
  }

  async inspectTextSendTarget(expected: ConversationContext): Promise<{
    ready: boolean;
    composerCount: number;
    buttonCount: number;
    buttonInitiallyDisabled: boolean;
    enterSubmits: boolean;
    editorCandidates: Array<{
      tag: string;
      classTokens: string[];
      contenteditable: string;
      role: string;
    }>;
  }> {
    this.assertWriteAllowed();
    const capability = await this.detectCapability();
    if (capability.kind !== "conversation")
      throw new Error(`connector_fail_closed:${capability.reason}`);
    const expectedPosition = JSON.stringify(expected.position_id);
    const expectedThread = JSON.stringify(expected.external_thread_id);
    const expectedTitle = JSON.stringify(expected.position_title ?? "");
    return this.executeReadScript<{
      ready: boolean;
      composerCount: number;
      buttonCount: number;
      buttonInitiallyDisabled: boolean;
      enterSubmits: boolean;
      editorCandidates: Array<{
        tag: string;
        classTokens: string[];
        contenteditable: string;
        role: string;
      }>;
    }>(
      `(() => {
        const expectedTitle = ${expectedTitle};
        const visible = ${runtimeVisibleFunction};
        const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        if (roots.length !== 1) throw new Error('conversation_page_invalid');
        const root = roots[0];
        const fixturePosition = root.getAttribute('data-position-id')?.trim() || '';
        const fixtureThread = root.getAttribute('data-thread-id')?.trim() || '';
        let identityMatches = fixturePosition || fixtureThread
          ? fixturePosition === ${expectedPosition} && fixtureThread === ${expectedThread}
          : false;
        if (!fixturePosition && !fixtureThread) {
          const current = new URL(location.href);
          const pathJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
          const titleSelectors = ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name'];
          const titles = titleSelectors.map((selector) => [...document.querySelectorAll(selector)].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean)).find((matches) => matches.length > 0) || [];
          const visiblePositions = [...root.querySelectorAll('.position-name,.position-content .name')].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean);
          const normalizedExpected = expectedTitle.replace(/\\s+/gu, '').trim();
          const detailMatches = Boolean(pathJobId) && pathJobId === ${expectedThread} && new Set(titles).size === 1 && titles[0] === normalizedExpected;
          const conversationMatches = (current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat')) && new Set(visiblePositions).size === 1 && visiblePositions[0] === normalizedExpected;
          identityMatches = Boolean(normalizedExpected) && (detailMatches || conversationMatches);
        }
        if (!identityMatches) throw new Error('conversation_page_invalid');
        const composer = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
        const buttons = [...document.querySelectorAll(${JSON.stringify(selectors.sendButton)})].filter(visible);
        const editorCandidates = [...root.querySelectorAll('[contenteditable],textarea')].filter(visible).slice(0, 10).map((element) => ({
          tag: element.tagName.toLowerCase(),
          classTokens: [...element.classList].filter((token) => /^[A-Za-z0-9_-]{1,80}$/u.test(token)),
          contenteditable: element.getAttribute('contenteditable') || '',
          role: element.getAttribute('role') || '',
        }));
        if (composer.length !== 1 || buttons.length !== 1) return {
          ready: false,
          composerCount: composer.length,
          buttonCount: buttons.length,
          buttonInitiallyDisabled: false,
          enterSubmits: false,
          editorCandidates,
        };
        const input = composer[0];
        if (!input.isContentEditable && input.getAttribute('contenteditable') !== 'true' && !('value' in input)) throw new Error('composer_not_editable');
        const button = buttons[0];
        return {
          ready: true,
          composerCount: composer.length,
          buttonCount: buttons.length,
          buttonInitiallyDisabled: Boolean(button.disabled || button.getAttribute('aria-disabled') === 'true'),
          enterSubmits: (document.body.textContent || '').includes('按Enter键发送'),
          editorCandidates,
        };
      })()`,
    );
  }

  async inspectOutboundTextEvidence(
    expected: ConversationContext,
    message: string,
  ): Promise<{
    outboundCount: number;
    exactMatchCount: number;
    stableExactMatchCount: number;
  }> {
    this.assertRunning();
    const capability = await this.detectCapability();
    if (capability.kind !== "conversation")
      throw new Error(`connector_fail_closed:${capability.reason}`);
    const normalizedMessage = message.trim();
    if (!normalizedMessage || normalizedMessage.length > 2000)
      throw new Error("message_length_invalid");
    const encoded = JSON.stringify(normalizedMessage);
    const expectedPosition = JSON.stringify(expected.position_id);
    const expectedThread = JSON.stringify(expected.external_thread_id);
    const expectedTitle = JSON.stringify(expected.position_title ?? "");
    return this.executeReadScript<{
      outboundCount: number;
      exactMatchCount: number;
      stableExactMatchCount: number;
    }>(
      `(() => {
        const message = ${encoded};
        const expectedTitle = ${expectedTitle};
        const visible = ${runtimeVisibleFunction};
        const bodyOf = (element) => {
          if (element.matches('[data-jobpilot="message"]')) return element.textContent?.trim() || '';
          for (const selector of ${JSON.stringify(selectors.messageBody)}) {
            const body = [...element.querySelectorAll(selector)].find(visible)?.textContent?.trim() || '';
            if (body) return body;
          }
          return '';
        };
        const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        if (roots.length !== 1) throw new Error('conversation_page_invalid');
        const root = roots[0];
        const fixturePosition = root.getAttribute('data-position-id')?.trim() || '';
        const fixtureThread = root.getAttribute('data-thread-id')?.trim() || '';
        let identityMatches = fixturePosition || fixtureThread
          ? fixturePosition === ${expectedPosition} && fixtureThread === ${expectedThread}
          : false;
        if (!fixturePosition && !fixtureThread) {
          const current = new URL(location.href);
          const pathJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
          const titleSelectors = ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name'];
          const titles = titleSelectors.map((selector) => [...document.querySelectorAll(selector)].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean)).find((matches) => matches.length > 0) || [];
          const visiblePositions = [...root.querySelectorAll('.position-name,.position-content .name')].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean);
          const normalizedExpected = expectedTitle.replace(/\\s+/gu, '').trim();
          const detailMatches = Boolean(pathJobId) && pathJobId === ${expectedThread} && new Set(titles).size === 1 && titles[0] === normalizedExpected;
          const conversationMatches = (current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat')) && new Set(visiblePositions).size === 1 && visiblePositions[0] === normalizedExpected;
          identityMatches = Boolean(normalizedExpected) && (detailMatches || conversationMatches);
        }
        if (!identityMatches) throw new Error('conversation_page_invalid');
        const outbound = [...root.querySelectorAll(${JSON.stringify(selectors.message)})].filter((element) => {
          if (!visible(element)) return false;
          const fixtureDirection = element.getAttribute('data-direction') || '';
          return fixtureDirection === 'outbound' || (!fixtureDirection && (element.matches('.item-myself,.right') || Boolean(element.closest('.item-myself,.right'))));
        });
        const entries = outbound.map((element) => ({
          id: element.getAttribute('data-external-id')?.trim() || element.getAttribute('data-mid')?.trim() || '',
          body: bodyOf(element),
        }));
        const exact = entries.filter((entry) => entry.body === message);
        return {
          outboundCount: entries.length,
          exactMatchCount: exact.length,
          stableExactMatchCount: exact.filter((entry) => entry.id).length,
        };
      })()`,
    );
  }

  async diagnoseTextInputEvents(
    expected: ConversationContext,
    message: string,
  ): Promise<{
    textMatches: boolean;
    textLength: number;
    eventCounts: Record<string, number>;
    trustedEventCounts: Record<string, number>;
    inputTypes: string[];
    button: {
      tag: string;
      classTokens: string[];
      type: string;
      role: string;
      disabled: boolean;
      textLooksSend: boolean;
      pointerEvents: string;
      inlineClick: boolean;
      vueEvents: string[];
      reactEvents: string[];
    };
    vueComponentCount: number;
    vueStateMatches: Array<{ component: string; paths: string[] }>;
    vueStateCandidates: Array<{
      component: string;
      path: string;
      length: number;
    }>;
    vueComponents: Array<{
      component: string;
      dataKeys: string[];
      propKeys: string[];
      computedKeys: string[];
      methodNames: string[];
      methodSources: string[];
      primitiveState: Record<string, string | number | boolean | null>;
      inputTextLength: number | null;
      inputTextMatches: boolean | null;
      inputTextTrimMatches: boolean | null;
      inputTextWhitespaceMatches: boolean | null;
    }>;
    listeners: Array<{
      scope: string;
      events: string[];
      handlerSources: string[];
    }>;
  }> {
    this.assertWriteAllowed();
    const normalizedMessage = message.trim();
    if (!normalizedMessage || normalizedMessage.length > 2000)
      throw new Error("message_length_invalid");
    const sendTarget = await this.inspectTextSendTarget(expected);
    if (!sendTarget.ready) throw new Error("live_input_target_invalid");
    if (!this.webContents.insertText)
      throw new Error("native_text_input_unavailable");
    this.showWindow();
    await this.webContents.executeJavaScript<boolean>(`(() => {
      const visible = ${runtimeVisibleFunction};
      const composer = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
      const buttons = [...document.querySelectorAll(${JSON.stringify(selectors.sendButton)})].filter(visible);
      if (composer.length !== 1 || buttons.length !== 1) throw new Error('diagnostic_target_changed');
      const input = composer[0];
      input.focus();
      if ('value' in input) input.value = '';
      else input.textContent = '';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: null, inputType: 'deleteContentBackward' }));
      const eventCounts = {};
      const trustedEventCounts = {};
      const inputTypes = [];
      const eventTypes = ['beforeinput', 'input', 'change', 'keydown', 'keypress', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend', 'paste'];
      const listeners = eventTypes.map((type) => {
        const listener = (event) => {
          eventCounts[type] = (eventCounts[type] || 0) + 1;
          if (event.isTrusted) trustedEventCounts[type] = (trustedEventCounts[type] || 0) + 1;
          if (typeof event.inputType === 'string' && /^[A-Za-z]{1,40}$/u.test(event.inputType) && !inputTypes.includes(event.inputType)) inputTypes.push(event.inputType);
        };
        input.addEventListener(type, listener, true);
        return { type, listener };
      });
      window.__jobpilotInputDiagnostic = { input, button: buttons[0], eventCounts, trustedEventCounts, inputTypes, listeners };
      return true;
    })()`);
    await this.webContents.insertText(normalizedMessage);
    if (!this.webContents.sendInputEvent)
      throw new Error("native_keyboard_input_unavailable");
    this.webContents.sendInputEvent({ type: "keyUp", keyCode: "A" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const encoded = JSON.stringify(normalizedMessage);
    const diagnostic = await this.webContents.executeJavaScript<{
      textMatches: boolean;
      textLength: number;
      eventCounts: Record<string, number>;
      trustedEventCounts: Record<string, number>;
      inputTypes: string[];
      button: {
        tag: string;
        classTokens: string[];
        type: string;
        role: string;
        disabled: boolean;
        textLooksSend: boolean;
        pointerEvents: string;
        inlineClick: boolean;
        vueEvents: string[];
        reactEvents: string[];
      };
      vueComponentCount: number;
      vueStateMatches: Array<{ component: string; paths: string[] }>;
      vueStateCandidates: Array<{
        component: string;
        path: string;
        length: number;
      }>;
      vueComponents: Array<{
        component: string;
        dataKeys: string[];
        propKeys: string[];
        computedKeys: string[];
        methodNames: string[];
        methodSources: string[];
        primitiveState: Record<string, string | number | boolean | null>;
        inputTextLength: number | null;
        inputTextMatches: boolean | null;
        inputTextTrimMatches: boolean | null;
        inputTextWhitespaceMatches: boolean | null;
      }>;
    }>(`(() => {
      const state = window.__jobpilotInputDiagnostic;
      if (!state) throw new Error('diagnostic_state_missing');
      const { input, button, eventCounts, trustedEventCounts, inputTypes, listeners } = state;
      for (const { type, listener } of listeners) input.removeEventListener(type, listener, true);
      delete window.__jobpilotInputDiagnostic;
      const current = ('value' in input ? input.value : input.textContent) || '';
      const ownKeys = Reflect.ownKeys(button).filter((key) => typeof key === 'string');
      const vueEvents = button._vei && typeof button._vei === 'object'
        ? Object.keys(button._vei).filter((name) => /^on[A-Za-z]{1,40}$/u.test(name)).slice(0, 20)
        : [];
      const reactKey = ownKeys.find((key) => key.startsWith('__reactProps'));
      const reactEvents = reactKey && button[reactKey] && typeof button[reactKey] === 'object'
        ? Object.keys(button[reactKey]).filter((name) => /^on[A-Za-z]{1,40}$/u.test(name)).slice(0, 20)
        : [];
      const componentSet = new Set();
      for (const start of [input, button]) {
        for (let element = start, depth = 0; element && depth < 12; element = element.parentElement, depth += 1) {
          if (element.__vue__) componentSet.add(element.__vue__);
        }
      }
      for (const initial of [...componentSet]) {
        for (let component = initial, depth = 0; component && depth < 10; component = component.$parent, depth += 1) componentSet.add(component);
      }
      const scan = (value, path, depth, seen, matches) => {
        if (matches.length >= 30 || value == null) return;
        if (typeof value === 'string') {
          if (value === ${encoded} && /^[A-Za-z0-9_.$-]{1,240}$/u.test(path)) matches.push(path);
          return;
        }
        if (depth >= 3 || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        for (const key of Object.keys(value).slice(0, 100)) {
          if (!/^[A-Za-z0-9_$-]{1,80}$/u.test(key)) continue;
          scan(value[key], path ? path + '.' + key : key, depth + 1, seen, matches);
        }
      };
      const vueStateMatches = [...componentSet].slice(0, 40).flatMap((component) => {
        const matches = [];
        scan(component._data, '_data', 0, new Set(), matches);
        scan(component.$props, '$props', 0, new Set(), matches);
        if (matches.length === 0) return [];
        const rawName = component.$options?.name || component.$options?._componentTag || 'anonymous';
        const name = /^[A-Za-z0-9_-]{1,100}$/u.test(rawName) ? rawName : 'anonymous';
        return [{ component: name, paths: matches }];
      });
      const vueStateCandidates = [];
      const scanCandidates = (value, path, depth, seen, component) => {
        if (vueStateCandidates.length >= 60 || value == null) return;
        if (typeof value === 'string') {
          if (value.length > 0 && value.length <= 4000 && /(message|content|text|input|chat|editor|send)/iu.test(path) && /^[A-Za-z0-9_.$-]{1,240}$/u.test(path)) {
            vueStateCandidates.push({ component, path, length: value.length });
          }
          return;
        }
        if (depth >= 5 || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        for (const key of Object.keys(value).slice(0, 120)) {
          if (!/^[A-Za-z0-9_$-]{1,80}$/u.test(key)) continue;
          scanCandidates(value[key], path ? path + '.' + key : key, depth + 1, seen, component);
        }
      };
      for (const component of [...componentSet].slice(0, 40)) {
        const rawName = component.$options?.name || component.$options?._componentTag || 'anonymous';
        const name = /^[A-Za-z0-9_-]{1,100}$/u.test(rawName) ? rawName : 'anonymous';
        scanCandidates(component._data, '_data', 0, new Set(), name);
        scanCandidates(component.$props, '$props', 0, new Set(), name);
        scanCandidates(component.$store?.state, '$store.state', 0, new Set(), name);
      }
      const vueComponents = [...componentSet].slice(0, 40).map((component) => {
        const rawName = component.$options?.name || component.$options?._componentTag || 'anonymous';
        const name = /^[A-Za-z0-9_-]{1,100}$/u.test(rawName) ? rawName : 'anonymous';
        const safeKeys = (value) => value && typeof value === 'object'
          ? Object.keys(value).filter((key) => /^[A-Za-z0-9_$-]{1,80}$/u.test(key)).slice(0, 100)
          : [];
        const methods = component.$options?.methods && typeof component.$options.methods === 'object' ? component.$options.methods : {};
        const methodNames = safeKeys(methods);
        const methodSources = methodNames.filter((method) => /(send|key|input|paste|editor|message|content|text|callback|observer|focus|blur|click|draft|delete|submit)/iu.test(method)).slice(0, 40).flatMap((method) => {
          const implementation = methods[method];
          return typeof implementation === 'function' ? [method + ':' + Function.prototype.toString.call(implementation).slice(0, 1600)] : [];
        });
        const primitiveState = {};
        for (const key of safeKeys(component._data)) {
          const value = component._data[key];
          if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) primitiveState[key] = typeof value === 'string' ? 'string:' + value.length : value;
        }
        let inputText = null;
        try {
          if (typeof component.getInputText === 'function') inputText = component.getInputText();
        } catch {}
        return {
          component: name,
          dataKeys: safeKeys(component._data),
          propKeys: safeKeys(component.$props),
          computedKeys: safeKeys(component.$options?.computed),
          methodNames,
          methodSources,
          primitiveState,
          inputTextLength: typeof inputText === 'string' ? inputText.length : null,
          inputTextMatches: typeof inputText === 'string' ? inputText === ${encoded} : null,
          inputTextTrimMatches: typeof inputText === 'string' ? inputText.trim() === ${encoded} : null,
          inputTextWhitespaceMatches: typeof inputText === 'string' ? inputText.replace(/\\s+/gu, ' ').trim() === ${encoded}.replace(/\\s+/gu, ' ').trim() : null,
        };
      });
      return {
        textMatches: current.trim() === ${encoded},
        textLength: current.trim().length,
        eventCounts,
        trustedEventCounts,
        inputTypes,
        button: {
          tag: button.tagName.toLowerCase(),
          classTokens: [...button.classList].filter((token) => /^[A-Za-z0-9_-]{1,80}$/u.test(token)),
          type: button.getAttribute('type') || '',
          role: button.getAttribute('role') || '',
          disabled: Boolean(button.disabled || button.getAttribute('aria-disabled') === 'true'),
          textLooksSend: /发送/u.test((button.textContent || '').trim()),
          pointerEvents: getComputedStyle(button).pointerEvents,
          inlineClick: typeof button.onclick === 'function',
          vueEvents,
          reactEvents,
        },
        vueComponentCount: componentSet.size,
        vueStateMatches,
        vueStateCandidates,
        vueComponents,
      };
    })()`);
    let attachedHere = false;
    const listeners: Array<{
      scope: string;
      events: string[];
      handlerSources: string[];
    }> = [];
    try {
      if (!this.webContents.debugger.isAttached()) {
        this.webContents.debugger.attach("1.3");
        attachedHere = true;
      }
      await this.webContents.debugger.sendCommand("Debugger.enable");
      const buttonExpression = `(() => {
        const visible = ${runtimeVisibleFunction};
        const buttons = [...document.querySelectorAll(${JSON.stringify(selectors.sendButton)})].filter(visible);
        return buttons.length === 1 ? buttons[0] : null;
      })()`;
      const composerExpression = `(() => {
        const visible = ${runtimeVisibleFunction};
        const composers = [...document.querySelectorAll(${JSON.stringify(selectors.composer)})].filter(visible);
        return composers.length === 1 ? composers[0] : null;
      })()`;
      const targets = [
        { scope: "composer", expression: composerExpression },
        {
          scope: "composer-parent-1",
          expression: `(${composerExpression})?.parentElement ?? null`,
        },
        {
          scope: "composer-parent-2",
          expression: `(${composerExpression})?.parentElement?.parentElement ?? null`,
        },
        { scope: "button", expression: buttonExpression },
        {
          scope: "parent-1",
          expression: `(${buttonExpression})?.parentElement ?? null`,
        },
        {
          scope: "parent-2",
          expression: `(${buttonExpression})?.parentElement?.parentElement ?? null`,
        },
        {
          scope: "parent-3",
          expression: `(${buttonExpression})?.parentElement?.parentElement?.parentElement ?? null`,
        },
        { scope: "document", expression: "document" },
        { scope: "window", expression: "window" },
      ];
      for (const target of targets) {
        const evaluation = (await this.webContents.debugger.sendCommand(
          "Runtime.evaluate",
          { expression: target.expression, returnByValue: false },
        )) as { result?: { objectId?: string }; exceptionDetails?: unknown };
        const objectId = evaluation.result?.objectId;
        if (evaluation.exceptionDetails || !objectId) continue;
        try {
          const response = (await this.webContents.debugger.sendCommand(
            "DOMDebugger.getEventListeners",
            { objectId, depth: 1, pierce: true },
          )) as {
            listeners?: Array<{
              type?: string;
              useCapture?: boolean;
              passive?: boolean;
              scriptId?: string;
              lineNumber?: number;
              columnNumber?: number;
              handler?: { objectId?: string };
              originalHandler?: { objectId?: string };
            }>;
          };
          const rawListeners = response.listeners ?? [];
          const events = rawListeners
            .flatMap((listener) => {
              const type = listener.type;
              return typeof type === "string" && /^[a-z]{1,40}$/u.test(type)
                ? [
                    `${type}:${listener.useCapture ? "capture" : "bubble"}:${listener.passive ? "passive" : "active"}`,
                  ]
                : [];
            })
            .slice(0, 40);
          const handlerSources: string[] = [];
          if (target.scope === "composer" || target.scope === "button") {
            for (const listener of rawListeners) {
              const handlerObjectId =
                listener.originalHandler?.objectId ??
                listener.handler?.objectId;
              const type = listener.type;
              if (
                typeof type !== "string" ||
                !["keydown", "keyup", "paste", "click"].includes(type)
              ) {
                continue;
              }
              if (handlerObjectId) {
                const sourceResult =
                  (await this.webContents.debugger.sendCommand(
                    "Runtime.callFunctionOn",
                    {
                      objectId: handlerObjectId,
                      functionDeclaration:
                        "function () { return Function.prototype.toString.call(this).slice(0, 1200); }",
                      returnByValue: true,
                    },
                  )) as { result?: { value?: unknown } };
                const source = sourceResult.result?.value;
                if (typeof source === "string") {
                  handlerSources.push(`${type}:${source}`);
                  continue;
                }
              }
              if (
                typeof listener.scriptId === "string" &&
                typeof listener.lineNumber === "number" &&
                typeof listener.columnNumber === "number"
              ) {
                const sourceResult =
                  (await this.webContents.debugger.sendCommand(
                    "Debugger.getScriptSource",
                    { scriptId: listener.scriptId },
                  )) as { scriptSource?: unknown };
                if (typeof sourceResult.scriptSource === "string") {
                  const sourceLine =
                    sourceResult.scriptSource.split("\n")[
                      listener.lineNumber
                    ] ?? "";
                  const start = Math.max(0, listener.columnNumber - 120);
                  handlerSources.push(
                    `${type}:${sourceLine.slice(start, listener.columnNumber + 1200)}`,
                  );
                }
              }
            }
          }
          listeners.push({ scope: target.scope, events, handlerSources });
        } finally {
          await this.webContents.debugger.sendCommand("Runtime.releaseObject", {
            objectId,
          });
        }
      }
    } finally {
      if (attachedHere && this.webContents.debugger.isAttached())
        this.webContents.debugger.detach();
    }
    return { ...diagnostic, listeners };
  }

  async sendFile(
    filePath: string,
    expected: ConversationContext,
  ): Promise<SendTextResult> {
    this.assertWriteAllowed();
    const capability = await this.detectCapability();
    if (capability.kind !== "conversation") {
      return { status: "failed", resultCode: `capability_${capability.kind}` };
    }
    let debuggerPort: WebContentsPort["debugger"] | undefined;
    let attachedHere = false;
    let fileSelected = false;
    let uploadStarted = false;
    let inputObjectId: string | undefined;
    let baselineIds: string[] = [];
    const expectedPosition = JSON.stringify(expected.position_id);
    const expectedThread = JSON.stringify(expected.external_thread_id);
    const expectedFileName = JSON.stringify(path.basename(filePath).trim());
    try {
      debuggerPort = this.webContents.debugger;
      if (!debuggerPort.isAttached()) {
        debuggerPort.attach("1.3");
        attachedHere = true;
      }
      const evaluation = (await debuggerPort.sendCommand(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const visible = ${runtimeVisibleFunction};
            const any = (items) => items.some((selector) => [...document.querySelectorAll(selector)].some(visible));
            const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
            const inputs = [...document.querySelectorAll('[data-jobpilot="file-input"]')].filter(visible);
            const buttons = [...document.querySelectorAll('[data-jobpilot="send-file"]')].filter(visible);
            if (any(${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}) || roots.length !== 1 || roots[0].getAttribute('data-position-id')?.trim() !== ${expectedPosition} || roots[0].getAttribute('data-thread-id')?.trim() !== ${expectedThread} || inputs.length !== 1 || buttons.length !== 1 || buttons[0].disabled || buttons[0].getAttribute('aria-disabled') === 'true') throw new Error('upload_target_invalid');
            return inputs[0];
          })()`,
          returnByValue: false,
        },
      )) as {
        result?: { objectId?: string };
        exceptionDetails?: unknown;
      };
      inputObjectId = evaluation.result?.objectId;
      if (evaluation.exceptionDetails || !inputObjectId) {
        return { status: "failed", resultCode: "upload_input_not_unique" };
      }
      const result = (await debuggerPort.sendCommand(
        "DOM.requestNode",
        { objectId: inputObjectId },
      )) as { nodeId?: number };
      if (!result.nodeId) {
        return { status: "failed", resultCode: "upload_input_not_unique" };
      }
      await debuggerPort.sendCommand("DOM.setFileInputFiles", {
        nodeId: result.nodeId,
        files: [filePath],
      });
      fileSelected = true;
      const prepared =
        await this.webContents.executeJavaScript<OutboundBaseline>(
          `(() => {
        const visible = ${runtimeVisibleFunction};
        const any = (items) => items.some((selector) => [...document.querySelectorAll(selector)].some(visible));
        const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
        const inputs = [...document.querySelectorAll('[data-jobpilot="file-input"]')].filter(visible);
        const buttons = [...document.querySelectorAll('[data-jobpilot="send-file"]')].filter(visible);
        if (any(${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login])}) || roots.length !== 1 || roots[0].getAttribute('data-position-id')?.trim() !== ${expectedPosition} || roots[0].getAttribute('data-thread-id')?.trim() !== ${expectedThread} || inputs.length !== 1 || buttons.length !== 1 || buttons[0].disabled || buttons[0].getAttribute('aria-disabled') === 'true') return { clicked: false, baselineIds: [], identityStable: true };
        const outbound = [...roots[0].querySelectorAll('[data-jobpilot="attachment"]')].filter((element) => visible(element) && element.getAttribute('data-direction') === 'outbound');
        const baselineIds = outbound.map((element) => element.getAttribute('data-external-id')?.trim() || '');
        if (baselineIds.some((id) => !id)) return { clicked: false, baselineIds: [], identityStable: false };
        buttons[0].click();
        return { clicked: true, baselineIds: [...new Set(baselineIds)], identityStable: true };
      })()`,
          true,
        );
      uploadStarted = prepared.clicked;
      baselineIds = prepared.baselineIds;
      if (!prepared.identityStable) {
        return {
          status: "unknown",
          resultCode: "attachment_identity_unstable",
        };
      }
      if (!uploadStarted)
        return { status: "failed", resultCode: "upload_send_target_invalid" };
      const encodedBaseline = JSON.stringify(baselineIds);
      for (
        let attempt = 0;
        attempt < this.confirmation.attempts;
        attempt += 1
      ) {
        if (this.stopped)
          return { status: "unknown", resultCode: "stopped_after_upload" };
        const confirmed = await this.webContents
          .executeJavaScript<OutboundConfirmation>(`(() =>
          (() => {
            const visible = ${runtimeVisibleFunction};
            const baseline = new Set(${encodedBaseline});
            const expectedFileName = ${expectedFileName};
            const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
            if (roots.length !== 1 || roots[0].getAttribute('data-position-id')?.trim() !== ${expectedPosition} || roots[0].getAttribute('data-thread-id')?.trim() !== ${expectedThread}) return 'unstable';
            const outbound = [...roots[0].querySelectorAll('[data-jobpilot="attachment"]')].filter((element) => visible(element) && element.getAttribute('data-direction') === 'outbound');
            const entries = outbound.map((element) => ({ id: element.getAttribute('data-external-id')?.trim() || '', fileName: element.getAttribute('data-file-name')?.trim() || '' }));
            if (entries.some((entry) => !entry.id)) return 'unstable';
            const newIds = [...new Set(entries.map((entry) => entry.id).filter((id) => !baseline.has(id)))];
            if (newIds.length === 0) return 'pending';
            if (newIds.length !== 1) return 'unstable';
            const newEntries = entries.filter((entry) => entry.id === newIds[0]);
            return newEntries.length > 0 && newEntries.every((entry) => entry.fileName === expectedFileName) ? 'confirmed' : 'unstable';
          })()
        )()`);
        if (confirmed === "confirmed")
          return { status: "succeeded", resultCode: "attachment_visible" };
        if (confirmed === "unstable")
          return {
            status: "unknown",
            resultCode: "attachment_identity_unstable",
          };
        if (attempt + 1 < this.confirmation.attempts) {
          await new Promise((resolve) =>
            setTimeout(resolve, this.confirmation.intervalMs),
          );
        }
      }
      return { status: "unknown", resultCode: "upload_confirmation_timeout" };
    } catch {
      return fileSelected
        ? { status: "unknown", resultCode: "upload_result_unknown" }
        : { status: "failed", resultCode: "upload_failed_before_send" };
    } finally {
      // Closing the window destroys WebContents; cleanup must not replace the action outcome.
      try {
        if (inputObjectId && debuggerPort?.isAttached()) {
          await debuggerPort.sendCommand("Runtime.releaseObject", {
            objectId: inputObjectId,
          });
        }
      } catch {
        // The remote object may be gone with its page.
      }
      try {
        if (attachedHere && debuggerPort?.isAttached()) debuggerPort.detach();
      } catch {
        // The debugger may have detached along with its page.
      }
    }
  }

  async syncVisibleMessages(
    expected?: ConversationContext,
  ): Promise<VisibleMessage[]> {
    this.assertRunning();
    const capability = await this.detectCapability();
    if (capability.kind !== "conversation")
      throw new Error(`connector_fail_closed:${capability.reason}`);
    return this.executeReadScript<VisibleMessage[]>(
      createBossProductionConversationReadScript(
        this.runtimeOrigin,
        expected ?? null,
      ),
    );
  }

  takeOver(): void {
    this.stop();
    this.showWindow();
  }

  async clearSession(): Promise<void> {
    this.stop();
    await clearBossSessionData(this.browserSession);
  }

  stop(): void {
    this.clearDocumentBatch();
    this.requestedKeyword = null;
    this.stopped = true;
    this.writesEnabled = false;
  }

  private assertRunning(): void {
    if (this.stopped) throw new Error("connector_stopped");
  }

  private assertWriteAllowed(): void {
    this.assertRunning();
    if (!this.writesEnabled) throw new Error("connector_readonly");
  }

  private async executeReadScript<T>(
    script: string,
    maxAttempts = 3,
    assertCurrent?: () => void,
  ): Promise<T> {
    const wrappedScript = `(async () => {
          try {
            return { ok: true, value: await (${script}) };
          } catch (error) {
            const raw = error && typeof error.message === 'string' ? error.message : '';
            const safe = /^[a-z0-9_.:-]{1,120}$/u.test(raw) ? raw : 'unexpected_renderer_error';
            return { ok: false, error: safe };
          }
        })()`;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      assertCurrent?.();
      try {
        const envelope =
          await this.webContents.executeJavaScript<ReadScriptEnvelope<T>>(
            wrappedScript,
          );
        if (!envelope.ok) throw new Error(envelope.error);
        return envelope.value;
      } catch (error) {
        const raw = error instanceof Error ? error.message : "";
        const transportFailure =
          raw.includes("Script failed to execute") ||
          raw.includes("Render frame was disposed") ||
          raw.includes("Object has been destroyed");
        if (!transportFailure) throw error;
        if (attempt + 1 === maxAttempts)
          throw new Error("renderer_execution_unavailable");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error("renderer_execution_unavailable");
  }

  private async readConversationContext(
    expected?: ConversationContext,
  ): Promise<ConversationContext> {
    const expectedJson = JSON.stringify(expected ?? null);
    const context = await this.executeReadScript<ConversationContext>(
      `(() => {
      const visible = ${runtimeVisibleFunction};
      const roots = [...new Set(${JSON.stringify(selectors.conversationRoot)}.flatMap((selector) => [...document.querySelectorAll(selector)]))].filter(visible);
      if (roots.length !== 1) throw new Error('conversation_root_count:' + roots.length);
      const position_id = roots[0].getAttribute('data-position-id')?.trim();
      const external_thread_id = roots[0].getAttribute('data-thread-id')?.trim();
      if (position_id && external_thread_id) return { position_id, external_thread_id };
      const expected = ${expectedJson};
      if (!expected || !expected.position_id || !expected.external_thread_id || !expected.position_title) throw new Error('conversation_mapping_required');
      const current = new URL(location.href);
      const detailJobId = current.pathname.match(/^\\/job_detail\\/([0-9A-Za-z_~-]{6,})\\.html$/u)?.[1] || '';
      const titleSelectors = ['[data-field="title"]', '.job-primary .name h1', '.job-primary h1', '.job-primary .name'];
      const titles = titleSelectors.map((selector) => [...document.querySelectorAll(selector)].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean)).find((matches) => matches.length > 0) || [];
      const expectedTitle = expected.position_title.replace(/\\s+/gu, '').trim();
      if (detailJobId) {
        if (detailJobId !== expected.external_thread_id) throw new Error('conversation_detail_identity_mismatch');
        if (new Set(titles).size !== 1 || titles[0] !== expectedTitle) throw new Error('conversation_position_identity_mismatch');
      } else if (current.pathname.includes('/web/geek/chat') || current.pathname.includes('/web/chat')) {
        const visiblePositions = [...roots[0].querySelectorAll('.position-name,.position-content .name')].filter(visible).map((element) => (element.textContent || '').replace(/\\s+/gu, '').trim()).filter(Boolean);
        if (new Set(visiblePositions).size !== 1 || visiblePositions[0] !== expectedTitle) throw new Error('conversation_position_identity_mismatch');
      } else {
        throw new Error('conversation_path_invalid');
      }
      return expected;
    })()`,
    );
    return context;
  }

  private nativeClick(rawX: number, rawY: number): void {
    if (!this.webContents.sendInputEvent)
      throw new Error("native_click_unavailable");
    const x = Math.round(rawX);
    const y = Math.round(rawY);
    this.webContents.sendInputEvent({ type: "mouseMove", x, y });
    this.webContents.sendInputEvent({
      type: "mouseDown",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    this.webContents.sendInputEvent({
      type: "mouseUp",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  }

  private runtimeUrl(target: string, errorCode: string): URL {
    const canonical = new URL(target, BOSS_ORIGIN);
    if (canonical.origin !== BOSS_ORIGIN) throw new Error(errorCode);
    return new URL(
      `${canonical.pathname}${canonical.search}${canonical.hash}`,
      this.runtimeOrigin,
    );
  }

  private canonicalUrl(target: string): string {
    const runtime = new URL(target);
    if (runtime.origin !== this.runtimeOrigin)
      throw new Error("job_origin_not_allowed");
    return new URL(
      `${runtime.pathname}${runtime.search}${runtime.hash}`,
      BOSS_ORIGIN,
    ).href;
  }
}
