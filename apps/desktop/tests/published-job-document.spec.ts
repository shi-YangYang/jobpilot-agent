import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";

import {
  BossConnector,
  type WebContentsPort,
} from "../src/connectors/boss/connector";
import {
  createPublishedDocumentReadScript,
  parsePublishedJobDocument,
} from "../src/connectors/boss/published-job-document";
import type { DiscoveredJob } from "../src/contracts";

const origin = "http://127.0.0.1:23001",
  page = origin + "/web/geek/jobs?query=Python";
const target: DiscoveredJob = {
  external_id: "public002",
  title: "Python 工程师",
  company: "示例企业",
  source_url: origin + "/job_detail/public002.html",
  location: "上海",
  salary_min: null,
  salary_max: null,
  education: null,
  experience: null,
};
const jd =
  "岗位职责：负责服务的设计、开发和单元测试，参与架构评审和系统维护。任职要求：熟悉 Python 与版本管理，有数据库应用经验。";
const listing = (
  href = target.source_url,
) => `<main class="job-list-container"><div class="job-card-wrap">
<a class="job-name" href="${href}">${target.title}</a><span class="company-name">${target.company}</span><span class="company-location">上海</span></div></main>`;
const documentHTML = (
  body = jd,
  employer = target.company,
) => `<title>示例岗位详情</title><div class="job-primary"><h1>${target.title}</h1></div>
<div class="sider-company"><span class="company-name">${employer}</span></div><section class="job-detail-section"><h3>职位描述</h3><div class="job-sec-text">${body}</div></section>`;
const makeSearch = () =>
  new JSDOM(listing(), {
    url: page,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
function response(html: string, url = target.source_url) {
  const r = new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  Object.defineProperty(r, "url", { value: url });
  return r;
}

describe("published search documents", () => {
  it("reads one unchanged public link without UI navigation and consumes it only once", async () => {
    const dom = makeSearch(),
      w = dom.window;
    w.fetch = vi.fn().mockResolvedValue(response(documentHTML()));
    w.TextDecoder = TextDecoder;
    const wc = {
      getURL: () => page,
      loadURL: vi.fn(),
      executeJavaScript: <T>(code: string) =>
        Promise.resolve(w.eval(code) as T),
    } as unknown as WebContentsPort;
    const cap = new BossConnector(
      wc,
      {
        clearStorageData: async () => {},
        clearCache: async () => {},
        clearAuthCache: async () => {},
      },
      () => {},
      origin,
    );
    cap.resumeReadOnly();
    cap.setCapturedJobCandidatesProvider(() => [
      {
        job_id: target.external_id,
        title: target.title!,
        company: target.company!,
        list_only: true,
      },
    ]);
    await expect(cap.readPublishedJobDocument(target)).rejects.toThrow(
      "public_search_record_unverified",
    );
    const [row] = await cap.scanVisibleResults(1);
    expect(row).toMatchObject({
      external_id: target.external_id,
      source_url: "https://www.zhipin.com/job_detail/public002.html",
    });
    expect(await cap.readPublishedJobDocument(row!)).toMatchObject({
      kind: "complete",
      detail: { external_id: target.external_id, jd_text: jd },
    });
    expect(w.fetch).toHaveBeenCalledWith(
      target.source_url,
      expect.objectContaining({
        method: "GET",
        redirect: "manual",
        credentials: "same-origin",
      }),
    );
    await expect(cap.readPublishedJobDocument(row!)).rejects.toThrow(
      "already_attempted",
    );
    expect(w.fetch).toHaveBeenCalledTimes(1);
    expect(wc.loadURL).not.toHaveBeenCalled();
    dom.window.close();
  });

  it.each(["query", "different_record", "anonymous", "duplicate"])(
    "refuses %s before any HTTP request",
    async (kind) => {
      const dom = makeSearch(),
        w = dom.window;
      w.fetch = vi.fn();
      const c = w.document.querySelector(".job-card-wrap")!;
      if (kind === "query")
        c.querySelector("a")!.href = target.source_url + "?tracking=synthetic";
      if (kind === "different_record")
        c.querySelector(".company-name")!.textContent = "另一家示例";
      if (kind === "duplicate") c.after(c.cloneNode(true));
      if (kind === "anonymous")
        c.insertAdjacentHTML(
          "afterbegin",
          '<span class="boss-info is-anonymous"></span>',
        );
      await expect(
        w.eval(createPublishedDocumentReadScript(page, target, "cancel")),
      ).rejects.toThrow(/public_card_/);
      expect(w.fetch).not.toHaveBeenCalled();
      w.close();
    },
  );

  it("stops on a challenge but discards just the returned document when its employer conflicts", async () => {
    const dom = makeSearch(),
      w = dom.window;
    w.TextDecoder = TextDecoder;
    w.fetch = vi
      .fn()
      .mockImplementationOnce(() =>
        Promise.resolve(response("<title>安全验证</title>")),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(response(documentHTML(jd, "不同企业"))),
      );
    const script = createPublishedDocumentReadScript(page, target, "cancel");
    await expect(w.eval(script)).rejects.toThrow("access_blocked");
    await expect(w.eval(script)).resolves.toEqual({
      kind: "incomplete",
      reason: "identity",
    });
    w.close();
  });

  it("cancels an in-flight read and does not retry it", async () => {
    const dom = makeSearch(),
      w = dom.window;
    let requested!: () => void;
    const start = new Promise<void>((resolve) => {
      requested = resolve;
    });
    w.fetch = vi.fn().mockImplementation(
      (_u: string, opt: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          opt.signal?.addEventListener("abort", () =>
            rej(new Error("aborted")),
          );
          requested();
        }),
    );
    const p = w.eval(createPublishedDocumentReadScript(page, target, "cancel"));
    await start;
    w.document.dispatchEvent(new w.Event("cancel"));
    await expect(p).rejects.toThrow("public_search_scope_lost");
    expect(w.fetch).toHaveBeenCalledTimes(1);
    w.close();
  });

  it.each([
    ["<span>暂无职位描述</span>", "placeholder"],
    ["负责维护接口", "short"],
    [
      "任职要求：熟悉数据平台、数据集成开发，并具备团队沟通能力和工程开发经验，负责持续维护...",
      "truncated",
    ],
    ["", "empty"],
    ["<span hidden>" + jd + "</span>", "empty"],
  ])("distinguishes incomplete response body (%s)", (s, reason) => {
    const d = new JSDOM();
    expect(
      parsePublishedJobDocument(d.window.document, documentHTML(s), {
        title: target.title!,
        company: target.company!,
      }),
    ).toEqual({ kind: "incomplete", reason });
    d.window.close();
  });

  it("uses the complete labelled body, never its unmarked metadata summary", () => {
    const d = new JSDOM(),
      doc = d.window.document;
    const who = { title: target.title!, company: target.company! };
    const full = jd + "任职要求还包括持续交付、接口质量和生产运维经验。";
    const summary = full.slice(0, 44); // Long enough to pass the minimum, no ellipsis.
    function read(html: string, ld: string) {
      const metadata = JSON.stringify({
        "@type": "JobPosting",
        title: who.title,
        hiringOrganization: { name: who.company },
        description: ld,
      });
      return parsePublishedJobDocument(
        doc,
        '<script type="application/ld+json">' +
          metadata +
          "</script>" +
          documentHTML(html),
        who,
      );
    }
    expect(read(full, summary)).toEqual({ kind: "complete", text: full });
    expect(read(summary, full)).toEqual({ kind: "complete", text: full });
    expect(read(full, full)).toEqual({ kind: "complete", text: full });
    expect(read(full, "完全不同的工作内容。" + summary)).toEqual({
      kind: "incomplete",
      reason: "ambiguous",
    });
    expect(read(summary + "…", summary)).toEqual({
      kind: "incomplete",
      reason: "truncated",
    });
    expect(read(summary, summary + "…")).toEqual({
      kind: "incomplete",
      reason: "truncated",
    });
    d.window.close();
  });

  it("proves the exact public recruiting brand without treating a labelled legal registration as a rival brand", () => {
    const d = new JSDOM(),
      who = { title: target.title!, company: target.company! };
    const html =
      documentHTML()
        .replace(
          "示例岗位详情",
          "「" + who.title + "招聘」_" + who.company + "招聘-BOSS直聘",
        )
        .replace(
          /<div class="sider-company">.*?<\/div>/u,
          '<section class="job-detail-company"><h3>工商信息</h3><ul class="level-list"><li class="company-name"><span>公司名称</span>独立合成登记名称</li></ul></section>',
        ) + "<svg><title>无关图标标题</title></svg>";
    const parse = (s: string) =>
      parsePublishedJobDocument(d.window.document, s, who);
    expect(parse(html)).toEqual({ kind: "complete", text: jd });
    expect(parse(html.replace("工商信息", "企业介绍"))).toEqual({
      kind: "incomplete",
      reason: "identity",
    });
    expect(parse(html.replace("_" + who.company, "_另一个品牌"))).toEqual({
      kind: "incomplete",
      reason: "identity",
    });
    expect(
      parse(
        html +
          '<div class="sider-company"><span class="company-name">冲突的品牌</span></div>',
      ),
    ).toEqual({ kind: "incomplete", reason: "identity" });
    expect(parse(html.replace(who.title + "</h1>", "不同职位</h1>"))).toEqual({
      kind: "incomplete",
      reason: "identity",
    });
    d.window.close();
  });

  it("accepts one matching public JobPosting but never a recommended or hidden field", () => {
    const d = new JSDOM(),
      doc = d.window.document,
      who = { title: target.title!, company: target.company! };
    const data = JSON.stringify({
      "@type": "JobPosting",
      title: target.title,
      hiringOrganization: { name: target.company },
      description: "<p>" + jd + "</p>",
    });
    expect(
      parsePublishedJobDocument(
        doc,
        '<script type="application/ld+json">' + data + "</script>",
        who,
      ),
    ).toEqual({ kind: "complete", text: jd });
    expect(
      parsePublishedJobDocument(
        doc,
        documentHTML().replace(
          'class="job-detail-section"',
          'class="job-detail-section more-job-section"',
        ),
        who,
      ),
    ).toMatchObject({ kind: "incomplete", reason: "missing" });
    d.window.close();
  });
});
