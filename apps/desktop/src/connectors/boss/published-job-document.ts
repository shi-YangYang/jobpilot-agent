import type { DiscoveredJob } from "../../contracts";
import type { PublishedDocumentReason } from "../connector";
import { runtimeVisibleFunction, selectors } from "./selectors";

type PublicIdentity = { title: string; company: string };
type DocumentBody =
  | { kind: "complete"; text: string }
  | { kind: "incomplete"; reason: PublishedDocumentReason };

export function validatePublishedJobBody(
  text: string,
  expand = false,
): DocumentBody {
  const norm = (value: string) => value.replace(/\s+/gu, " ").trim();
  const fail = (reason: PublishedDocumentReason): DocumentBody => ({
    kind: "incomplete",
    reason,
  });
  const s = text.trim().split(/\n/u).map(norm).filter(Boolean).join("\n");
  if (!s) return fail("empty");
  if (
    /^(?:请先登录|请登录|登录后|完成.{0,4}验证后).{0,16}(?:查看|阅读|显示).{0,10}(?:全文|完整|职位描述)/u.test(
      s,
    )
  )
    throw new Error("public_document_access_blocked");
  if (expand || /(?:…|\.{3,})\s*$/u.test(s)) return fail("truncated");
  if (
    /^(?:暂无(?:职位|岗位)?描述|暂无|加载中|内容已隐藏)[。.!！\s]*$/u.test(s) ||
    /(?:展开|点击|登录|打开.{0,15}(?:App|APP|直聘)|下载.{0,15}(?:App|APP|直聘)).{0,12}(?:全文|完整|查看更多|职位描述)/iu.test(
      s,
    )
  )
    return fail("placeholder");
  if (s.length < 40) return fail("short");
  if (s.length > 20_000) return fail("oversize");
  return { kind: "complete", text: s };
}

/** Runs against an inert document fragment. Do not insert it into the live DOM. */
export function parsePublishedJobDocument(
  doc: Document,
  html: string,
  card: PublicIdentity,
  validateBody: typeof validatePublishedJobBody = validatePublishedJobBody,
): DocumentBody {
  const template = doc.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  const norm = (s: string | null | undefined) =>
    (s ?? "").replace(/\s+/gu, " ").trim();
  const named = (e: Element) => norm(e.textContent);
  const excluded =
    "script,style,template,noscript,[hidden],[aria-hidden=true],.more-job-section,.job-card-wrap,.job-recommend,.recommend-job-list";
  function usable(e: Element) {
    if (e.closest(excluded)) return false;
    for (let p: Element | null = e; p; p = p.parentElement) {
      if (
        /display\s*:\s*none|visibility\s*:\s*(hidden|collapse)/iu.test(
          p.getAttribute("style") || "",
        )
      )
        return false;
    }
    return true;
  }
  function lines(node: Node): string {
    if (node.nodeType === 3) return node.textContent || "";
    if (node.nodeType === 1) {
      const el = node as Element;
      if (!usable(el)) return "";
      if (el.tagName === "BR") return "\n";
    }
    const content = Array.from(node.childNodes, lines).join("");
    return /^(P|DIV|LI)$/u.test(node.nodeName) ? content + "\n" : content;
  }
  const fail = (reason: PublishedDocumentReason): DocumentBody => ({
    kind: "incomplete",
    reason,
  });
  const body = validateBody;
  const pageTitles = Array.from(root.querySelectorAll("title")).filter(
    (e) =>
      e.namespaceURI === "http://www.w3.org/1999/xhtml" &&
      (e.parentNode === root || e.parentElement?.tagName === "HEAD"),
  );
  const pageTitle = pageTitles.length === 1 ? named(pageTitles[0]!) : "";
  if (
    pageTitles.some((e) =>
      /安全验证|访问验证|security check|^登录/iu.test(named(e)),
    ) ||
    Array.from(
      root.querySelectorAll(
        '#captcha,.captcha,.nc-container,#security-check,.security-check,[class*="geetest"],[data-jobpilot="captcha"],[data-jobpilot="risk-control"],[data-jobpilot="login"],form[action*="login"],form input[type="password"]',
      ),
    ).some(usable)
  )
    throw new Error("public_document_access_blocked");

  function nodes(selector: string) {
    return Array.from(root.querySelectorAll(selector)).filter(usable);
  }
  // A company-name field in the explicitly labelled business-registration list
  // is not the recruiting brand. An unlabelled or ambiguous field remains a
  // potential conflict and must never be dismissed based on a company suffix.
  function registrationRow(e: Element) {
    const section = e.closest(".job-detail-company");
    const list = e.closest(".level-list");
    if (!section || !list || list.closest(".job-detail-company") !== section)
      return false;
    const walker = doc.createTreeWalker(e, 4); // SHOW_TEXT; a value can be a bare text node.
    const fields: string[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const value = norm(n.textContent);
      if (value && n.parentElement && usable(n.parentElement))
        fields.push(value);
    }
    if (fields.length !== 2 || !/^公司名称[：:]?$/u.test(fields[0]!))
      return false;
    const labels = Array.from(section.querySelectorAll("*")).filter(
      (n) =>
        usable(n) &&
        n.closest(".job-detail-company") === section &&
        !n.closest(".level-list") &&
        named(n) === "工商信息" &&
        !Array.from(n.children).some(
          (c) => usable(c) && named(c) === "工商信息",
        ) &&
        n.compareDocumentPosition(e) & 4,
    );
    return labels.length === 1;
  }
  const headings = nodes(".job-primary h1,.job-banner h1");
  const employers = nodes(
    ".job-company .company-name,.sider-company .company-info a,.job-detail-company .company-name,.sider-company .company-name",
  ).filter((e) => named(e));
  const registrations = employers.filter(registrationRow);
  const brands = new Set(
    employers.filter((e) => !registrations.includes(e)).map(named),
  );
  const title = norm(card.title),
    company = norm(card.company);
  const h1Matches = headings.length === 1 && named(headings[0]!) === title;
  const expectedTitle = "「" + title + "招聘」_" + company + "招聘-BOSS直聘";
  const hasPublishedEmployer =
    h1Matches &&
    headings[0]!.matches(".job-primary h1") &&
    pageTitle === expectedTitle;
  if (
    !title ||
    !company ||
    registrations.length > 1 ||
    (headings.length && !h1Matches) ||
    brands.size > 1 ||
    (brands.size === 1 && !brands.has(company)) ||
    (/^「.+招聘」_.+招聘-BOSS直聘$/u.test(pageTitle) &&
      pageTitle !== expectedTitle)
  )
    return fail("identity");
  const domIdentity =
    h1Matches && (brands.has(company) || hasPublishedEmployer);
  const postings: Record<string, unknown>[] = [];
  for (const script of root.querySelectorAll(
    'script[type="application/ld+json"]',
  )) {
    const raw = script.textContent || "";
    if (raw.length > 200_000) continue;
    try {
      const parsed = JSON.parse(raw);
      const top = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of top.flatMap((entry) => [
        entry,
        ...(Array.isArray(entry?.["@graph"]) ? entry["@graph"] : []),
      ])) {
        if (item && [item["@type"]].flat().includes("JobPosting"))
          postings.push(item);
      }
    } catch {
      /* Other non-job metadata is not a source of descriptions. */
    }
  }
  let structured: DocumentBody | null = null;
  let structuredText = "";
  if (postings.length > 1) return fail("identity");
  if (postings.length === 1) {
    const job = postings[0]!;
    const organization = job.hiringOrganization as
      { name?: unknown } | undefined;
    if (
      typeof job.title !== "string" ||
      norm(job.title) !== norm(card.title) ||
      typeof organization?.name !== "string" ||
      norm(organization.name) !== norm(card.company)
    )
      return fail("identity");
    if (
      typeof job.description === "string" &&
      job.description.length <= 40_000
    ) {
      const description = doc.createElement("template");
      description.innerHTML = job.description;
      structuredText = lines(description.content);
      structured = body(structuredText);
    }
  }
  const sectionSelector = ".job-detail-section,.job-sec";
  const labels = Array.from(
    root.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]"),
  ).filter(
    (e) => usable(e) && named(e) === "职位描述" && e.closest(sectionSelector),
  );
  if (!labels.length)
    return structured ?? fail(domIdentity ? "missing" : "identity");
  if (labels.length !== 1) return fail("ambiguous");
  if (!domIdentity) return fail("identity");
  const label = labels[0]!,
    owner = label.closest(sectionSelector)!;
  function follows(first: Node, second: Node) {
    return !!(first.compareDocumentPosition(second) & 4);
  }
  const next = Array.from(
    owner.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]"),
  ).find(
    (e) =>
      usable(e) &&
      e.closest(sectionSelector) === owner &&
      !e.closest(".text,.job-sec-text") &&
      follows(label, e),
  );
  const bodies = Array.from(
    owner.querySelectorAll(".job-sec-text,.text"),
  ).filter(
    (e) =>
      usable(e) &&
      e.closest(sectionSelector) === owner &&
      follows(label, e) &&
      (!next || follows(e, next)),
  );
  if (bodies.length !== 1)
    return {
      kind: "incomplete",
      reason: bodies.length ? "ambiguous" : "missing",
    };
  const expand = Array.from(
    owner.querySelectorAll("button,a,[role=button]"),
  ).some(
    (e) =>
      usable(e) &&
      /展开全文|查看全文|展开全部|查看完整|显示全文/.test(named(e)),
  );
  const visibleText = lines(bodies[0]!);
  const published = body(visibleText, expand);
  if (!structured) return published;

  // Neither an abbreviated metadata field nor a matching HTTP/identity result
  // proves completeness. Reconcile the two published descriptions, never splice.
  if (published.kind === "incomplete") {
    if (
      published.reason === "short" &&
      structured.kind === "complete" &&
      norm(structured.text).startsWith(norm(visibleText))
    )
      return structured;
    // An explicit expansion, access or truncation marker in the public section wins.
    return published;
  }
  const domText = norm(published.text);
  if (structured.kind === "complete") {
    const ldText = norm(structured.text);
    if (domText.startsWith(ldText)) return published;
    if (ldText.startsWith(domText)) return structured;
    return fail("ambiguous");
  }
  if (structured.reason === "empty" || structured.reason === "placeholder")
    return published;
  const prefix = norm(structuredText.replace(/(?:…|\.{3,})\s*$/u, ""));
  if (
    (structured.reason === "short" || structured.reason === "truncated") &&
    prefix &&
    domText.length > prefix.length &&
    domText.startsWith(prefix)
  )
    return published;
  return fail(
    structured.reason === "truncated" && domText === prefix
      ? "truncated"
      : "ambiguous",
  );
}

async function fetchCardDocument(
  page: string,
  item: Pick<DiscoveredJob, "external_id" | "title" | "company" | "source_url">,
  visible: (element: Element) => boolean,
  blocked: string,
  cancelEvent: string,
  parse: typeof parsePublishedJobDocument,
): Promise<DocumentBody> {
  const canonical = (s: string) => s.replace(/\s+/gu, " ").trim();
  function publishedLink() {
    const url = new URL(location.href);
    const loopback =
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (
      (url.origin !== "https://www.zhipin.com" && !loopback) ||
      url.username ||
      url.password ||
      !/^\/web\/geek\/jobs?\/?$/u.test(url.pathname) ||
      url.searchParams.getAll("query").length !== 1 ||
      !url.searchParams.get("query")?.trim()
    )
      throw new Error("public_search_scope_lost");
    if (
      document.hidden ||
      location.href !== page ||
      !item.title ||
      !item.company
    )
      throw new Error("public_search_scope_lost");
    if (Array.from(document.querySelectorAll(blocked)).some(visible))
      throw new Error("public_document_access_blocked");
    const roots = Array.from(
      document.querySelectorAll(
        '.job-list-container,.job-list-box,.search-job-result,[data-jobpilot="search-results"]',
      ),
    ).filter(visible);
    if (roots.length !== 1) throw new Error("public_search_scope_lost");
    const found: string[] = [];
    for (const c of Array.from(
      roots[0]!.querySelectorAll('.job-card-wrap,[data-jobpilot="job-card"]'),
    ).filter(visible)) {
      const links = Array.from(c.querySelectorAll<HTMLAnchorElement>("a[href]"))
        .filter(visible)
        .filter((a) => {
          const u = new URL(a.href);
          return (
            u.origin === location.origin &&
            /^\/job_detail\/[\w~-]{6,}\.html$/u.test(u.pathname) &&
            u.pathname.slice(12, -5) === item.external_id
          );
        });
      if (!links.length) continue;
      const value = (q: string) =>
        Array.from(c.querySelectorAll(q))
          .filter(visible)
          .map((e) => canonical(e.textContent || ""))
          .find(Boolean);
      if (
        c.querySelector(".boss-info.is-anonymous") ||
        (value('[data-field="title"]') || value(".job-name")) !==
          canonical(item.title) ||
        (value('[data-field="company"]') ||
          value(".company-name") ||
          value(".boss-name")) !== canonical(item.company)
      )
        throw new Error("public_card_identity_mismatch");
      const a = links.find(
        (link) =>
          link.href === item.source_url &&
          !new URL(link.href).search &&
          !new URL(link.href).hash &&
          !new URL(link.href).username &&
          !new URL(link.href).password &&
          !/[?#]/u.test(link.href),
      );
      if (!a) throw new Error("public_card_link_unavailable");
      found.push(a.href); // Never construct a fetch URL from a job ID.
    }
    if (found.length !== 1) throw new Error("public_card_not_unique");
    return found[0]!;
  }
  const href = publishedLink();
  const control = new AbortController();
  let expired = false;
  const abort = () => control.abort();
  const onVisibility = () => {
    if (document.hidden) abort();
  };
  window.addEventListener("pagehide", abort, { once: true });
  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener(cancelEvent, abort, { once: true });
  const timeout = setTimeout(() => {
    expired = true;
    abort();
  }, 9_000);
  try {
    const response = await fetch(href, {
      method: "GET",
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "manual",
      cache: "no-store",
      signal: control.signal,
    });
    if (response.type === "opaqueredirect" || response.redirected)
      throw new Error("public_document_redirected");
    if (response.status !== 200) throw new Error("public_document_http_error");
    if (
      response.url !== href ||
      !/^text\/html(?:\s*;|$)/iu.test(
        response.headers.get("content-type") || "",
      )
    )
      throw new Error("public_document_not_html");
    const max = 1_600_000;
    if (!response.body) throw new Error("public_document_response_missing");
    if (Number(response.headers.get("content-length") || 0) > max)
      throw new Error("public_document_size_limit");
    const reader = response.body.getReader(),
      decoder = new TextDecoder("utf-8");
    let size = 0,
      html = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > max) throw new Error("public_document_size_limit");
        html += decoder.decode(chunk.value, { stream: true });
      }
      html += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    if (control.signal.aborted || href !== publishedLink())
      throw new Error("public_search_scope_lost");
    return parse(document, html, {
      title: item.title!,
      company: item.company!,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (/^public_[a-z_]{1,50}$/u.test(code)) throw error;
    throw new Error(
      expired
        ? "public_document_timeout"
        : control.signal.aborted
          ? "public_search_scope_lost"
          : "public_document_network_error",
    );
  } finally {
    clearTimeout(timeout);
    control.abort();
    window.removeEventListener("pagehide", abort);
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener(cancelEvent, abort);
  }
}

export function createPublishedDocumentReadScript(
  page: string,
  item: DiscoveredJob,
  cancelEvent: string,
): string {
  const { external_id, source_url, title, company } = item;
  return `(${fetchCardDocument.toString()})(${JSON.stringify(page)},${JSON.stringify({ external_id, source_url, title, company })},${runtimeVisibleFunction},${JSON.stringify([...selectors.captcha, ...selectors.riskControl, ...selectors.login].join(","))},${JSON.stringify(cancelEvent)},((doc, html, card) => (${parsePublishedJobDocument.toString()})(doc, html, card, (${validatePublishedJobBody.toString()}))))`;
}
