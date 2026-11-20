import http, { type IncomingMessage, type ServerResponse } from "node:http";

type FixtureJob = "primary" | "followup";

export interface FixtureSendAttempt {
  job: FixtureJob;
  message: string;
  confirmed: boolean;
  externalId: string | null;
  platformTime: string;
}

export interface FixtureFlowSnapshot {
  searchLoads: number;
  detailLoads: number;
  contactOpens: number;
  conversationLoads: number;
}

interface BossFixtureOptions {
  productionSearchWithoutCapture?: boolean;
  headlessReadOnly?: boolean;
}

function html(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function jsonBody(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let serialized = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      serialized += chunk;
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(serialized) as Record<string, unknown>);
      } catch (error) {
        reject(
          error instanceof Error ? error : new Error("fixture_json_invalid"),
        );
      }
    });
    request.on("error", reject);
  });
}

function respond(
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string,
): void {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  response.end(body);
}

export class BossFixtureServer {
  private readonly server: ReturnType<typeof http.createServer>;

  private readonly positions: Partial<Record<FixtureJob, string>> = {};
  private readonly attempts: FixtureSendAttempt[] = [];
  private readonly flow: FixtureFlowSnapshot = {
    searchLoads: 0,
    detailLoads: 0,
    contactOpens: 0,
    conversationLoads: 0,
  };
  private unknownNext = false;
  private headlessRevision = 1;
  private headlessGate: "ready" | "captcha" | "login" = "ready";
  private keywordRequests = 0;
  private issuedRotation = "";
  private readonly browserUserAgents = new Set<string>();
  origin = "";

  constructor(private readonly options: BossFixtureOptions = {}) {
    this.server = http.createServer((request, response) => {
      void this.route(request, response);
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    const address = this.server.address();
    if (!address || typeof address === "string")
      throw new Error("fixture_server_address_missing");
    this.origin = `http://127.0.0.1:${String(address.port)}`;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  setHeadlessRevision(revision: number): void { this.headlessRevision = revision; }
  setHeadlessGate(gate: "ready" | "captcha" | "login"): void { this.headlessGate = gate; }
  headlessSnapshot(): { keywordRequests: number; browserUserAgents: string[] } {
    return { keywordRequests: this.keywordRequests, browserUserAgents: [...this.browserUserAgents] };
  }

  setPosition(job: FixtureJob, positionId: string): void {
    this.positions[job] = positionId;
  }

  armUnknownResult(): void {
    this.unknownNext = true;
  }

  sendAttempts(): FixtureSendAttempt[] {
    return [...this.attempts];
  }

  flowSnapshot(): FixtureFlowSnapshot {
    return { ...this.flow };
  }

  private async route(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    try {
      const url = new URL(
        request.url ?? "/",
        this.origin || "http://127.0.0.1",
      );
      if (this.options.headlessReadOnly) {
        this.browserUserAgents.add(request.headers["user-agent"] || "");
        if (url.pathname === "/web/geek/jobs" || url.pathname.startsWith("/job_detail/")) {
          const cookie = request.headers.cookie || "";
          const authenticated = cookie.includes("synthetic_login=yes") && (!this.issuedRotation || cookie.includes(`synthetic_rotation=${this.issuedRotation}`));
          const gate = authenticated ? this.headlessGate : "login";
          if (gate !== "ready") {
            respond(response, 200, "text/html; charset=utf-8", `<main data-jobpilot="${gate === "login" ? "login" : "captcha"}">合成访问检查</main>`);
            return;
          }
        }
        if (url.pathname === "/wapi/zpgeek/search/joblist.json" && request.method === "POST") {
          this.keywordRequests++;
          this.issuedRotation = `R${this.headlessRevision}`;
          response.setHeader("Set-Cookie", `synthetic_rotation=${this.issuedRotation}; Path=/; HttpOnly; SameSite=Lax`);
          respond(response, 200, "application/json", JSON.stringify({ code: 0, zpData: { jobList: [
            { encryptJobId: "synthetic-e2e-primary", jobName: `Python 后端工程师 R${this.headlessRevision}`, brandName: "合成链路科技" },
            { encryptJobId: "synthetic-e2e-followup", jobName: `Python 平台工程师 R${this.headlessRevision}`, brandName: "合成跟进科技" },
          ] } }));
          return;
        }
      }
      if (
        request.method === "POST" &&
        url.pathname === "/fixture/contact-opened"
      ) {
        this.flow.contactOpens += 1;
        respond(response, 204, "text/plain", "");
        return;
      }
      if (request.method === "POST" && url.pathname === "/fixture/send") {
        const body = await jsonBody(request);
        const job = body.job;
        const message = body.message;
        if (
          (job !== "primary" && job !== "followup") ||
          typeof message !== "string"
        ) {
          respond(
            response,
            422,
            "application/json",
            '{"error":"invalid_send"}',
          );
          return;
        }
        const fixtureJob = job as FixtureJob;
        const confirmed = !this.unknownNext;
        this.unknownNext = false;
        const priorConfirmed = this.attempts.filter(
          (attempt) => attempt.job === fixtureJob && attempt.confirmed,
        ).length;
        const platformTime =
          fixtureJob === "followup" && priorConfirmed === 0
            ? "2026-08-20T00:00:00Z"
            : new Date().toISOString();
        const externalId = confirmed
          ? `fixture-out-${fixtureJob}-${String(priorConfirmed)}`
          : null;
        this.attempts.push({
          job: fixtureJob,
          message,
          confirmed,
          externalId,
          platformTime,
        });
        respond(
          response,
          200,
          "application/json",
          JSON.stringify({ confirmed, externalId, platformTime }),
        );
        return;
      }
      if (url.pathname === "/fixture/position") {
        const job = url.searchParams.get("job") as FixtureJob | null;
        const positionId = job ? this.positions[job] : undefined;
        respond(
          response,
          positionId ? 200 : 409,
          "application/json",
          JSON.stringify({ ready: Boolean(positionId) }),
        );
        return;
      }
      if (url.pathname === "/dom-changed") {
        respond(
          response,
          200,
          "text/html; charset=utf-8",
          "<!doctype html><p>changed</p>",
        );
        return;
      }
      if (
        request.method === "GET" &&
        url.pathname === "/wapi/zpgeek/pc/recommend/job/list.json"
      ) {
        respond(
          response,
          200,
          "application/json",
          JSON.stringify({
            code: 0,
            zpData: {
              jobList: [
                {
                  brandName: "合成链路科技",
                  encryptJobId: "synthetic-e2e-primary",
                  jobName: "后端工程师",
                  securityId: "synthetic-private-security-primary",
                },
                {
                  brandName: "合成跟进科技",
                  encryptJobId: "synthetic-e2e-followup",
                  jobName: "平台工程师",
                  securityId: "synthetic-private-security-followup",
                },
              ],
            },
          }),
        );
        return;
      }
      if (
        request.method === "GET" &&
        url.pathname === "/wapi/zpgeek/job/detail.json"
      ) {
        const securityId = url.searchParams.get("securityId");
        if (securityId !== "synthetic-private-security-primary") {
          respond(
            response,
            404,
            "application/json",
            '{"code":404,"message":"not found"}',
          );
          return;
        }
        respond(
          response,
          200,
          "application/json",
          JSON.stringify({
            code: 0,
            zpData: {
              brandComInfo: { brandName: "合成链路科技" },
              jobInfo: {
                encryptJobId: "synthetic-e2e-primary",
                jobName: "后端工程师",
                postDescription:
                  "岗位职责：负责合成平台 API 开发与维护。任职要求：五年工程经验，本科，熟悉 Python、Docker 和 PostgreSQL。",
              },
            },
          }),
        );
        return;
      }
      if (url.pathname === "/") {
        response.writeHead(302, {
          Location: "/web/geek/jobs",
          "Cache-Control": "no-store",
        });
        response.end();
        return;
      }
      if (url.pathname === "/web/geek/jobs") {
        this.flow.searchLoads += 1;
        respond(
          response,
          200,
          "text/html; charset=utf-8",
          this.options.headlessReadOnly
            ? this.headlessSearchPage()
            : this.options.productionSearchWithoutCapture
              ? this.productionSearchPage()
              : this.searchPage(),
        );
        return;
      }
      if (url.pathname === "/web/geek/jobs-production-no-capture") {
        respond(
          response,
          200,
          "text/html; charset=utf-8",
          this.productionSearchPage(),
        );
        return;
      }
      if (url.pathname.startsWith("/job_detail/")) {
        this.flow.detailLoads += 1;
        const job = url.pathname.includes("followup") ? "followup" : "primary";
        respond(
          response,
          200,
          "text/html; charset=utf-8",
          this.options.headlessReadOnly
            ? this.headlessDetailPage(job)
            : url.searchParams.get("readonlyApi") === "1"
              ? this.readOnlyApiDetailPage()
              : this.detailPage(
                job,
                url.searchParams.get("readonlyOverlay") === "1",
              ),
        );
        return;
      }
      if (
        url.pathname === "/web/geek/chat" ||
        url.pathname === "/web/chat/index" ||
        url.pathname.includes("synthetic-thread-primary") ||
        url.pathname.includes("synthetic-thread-followup")
      ) {
        this.flow.conversationLoads += 1;
        const job =
          url.searchParams.get("job") === "followup" ||
          url.pathname.includes("followup")
            ? "followup"
            : "primary";
        respond(
          response,
          200,
          "text/html; charset=utf-8",
          url.searchParams.get("readonlyValues") === "1"
            ? this.readOnlyConversationPage()
            : this.conversationPage(job),
        );
        return;
      }
      respond(response, 404, "text/plain; charset=utf-8", "not found");
    } catch (error) {
      respond(
        response,
        500,
        "application/json",
        JSON.stringify({
          error: error instanceof Error ? error.message : "fixture_error",
        }),
      );
    }
  }

  private headlessSearchPage(): string {
    return this.searchPage()
      .replaceAll(' data-jobpilot="job-card"', "")
      .replaceAll("后端工程师", `Python 后端工程师 R${this.headlessRevision}`)
      .replaceAll("平台工程师", `Python 平台工程师 R${this.headlessRevision}`)
      .replace("void fetch('/wapi/zpgeek/pc/recommend/job/list.json?_=1787492321000');", "if(new URL(location.href).searchParams.has('query')) void fetch('/wapi/zpgeek/search/joblist.json',{method:'POST',body:JSON.stringify({query:new URL(location.href).searchParams.get('query')})});");
  }

  private headlessDetailPage(job: FixtureJob): string {
    const detail = this.detailPage(job)
      .replaceAll("后端工程师", `Python 后端工程师 R${this.headlessRevision}`)
      .replaceAll("平台工程师", `Python 平台工程师 R${this.headlessRevision}`)
      .match(/<main[\s\S]*?<\/main>/u)?.[0];
    // A static HTML fetch cannot obtain this JD: it only appears after JS renders.
    return `<!doctype html><html><body><p>正在加载</p><script>setTimeout(() => {document.body.innerHTML = ${JSON.stringify(detail)};}, 100);</script></body></html>`;
  }

  private searchPage(): string {
    const card = (
      job: FixtureJob,
      title: string,
      company: string,
      externalId: string,
    ) => `
      <article class="job-card-wrap" data-jobpilot="job-card" data-external-id="${externalId}">
        <a href="/job_detail/${externalId}.html">
          <span class="job-name" data-field="title">${title}</span>
          <span class="boss-name" data-field="company">${company}</span>
          <span data-field="location">上海</span>
          <span data-field="salary" data-min="20000" data-max="30000">20-30K</span>
          <span data-field="experience">3-5年</span>
          <span data-field="education">本科</span>
          <span data-fixture-job="${job}"></span>
        </a>
      </article>`;
    return `<!doctype html><html><body><nav><a href="/web/geek/jobs?city=990000001">上海</a></nav><main class="job-list-container" data-jobpilot="search-results">
      ${card("primary", "后端工程师", "合成链路科技", "synthetic-e2e-primary")}
      ${card("followup", "平台工程师", "合成跟进科技", "synthetic-e2e-followup")}
    </main>
    <aside class="chat-container" data-fixture-persistent-root="conversation">
      <p>搜索页保留的非当前页面聊天容器</p>
    </aside>
    <script>void fetch('/wapi/zpgeek/pc/recommend/job/list.json?_=1787492321000');</script></body></html>`;
  }

  private productionSearchPage(): string {
    const card = (
      title: string,
      company: string,
      externalId: string,
    ): string => `
        <article class="job-card-wrap">
          <a href="/job_detail/${externalId}.html${this.options.productionSearchWithoutCapture ? "?readonlyOverlay=1" : ""}">
            <span class="job-name">${title}</span>
          </a>
          <span class="job-salary">20-30K</span>
          <span class="boss-name">${company}</span>
          <span class="company-location">上海</span>
          <ul class="tag-list"><li>3-5年</li><li>本科</li></ul>
        </article>`;
    return `<!doctype html><html><body>
      <main class="job-list-container">
        ${card("后端工程师", "合成链路科技", "synthetic-e2e-primary")}
        ${card("平台工程师", "合成跟进科技", "synthetic-e2e-followup")}
      </main>
      <aside class="chat-container"><p>SPA 保留的聊天容器</p></aside>
    </body></html>`;
  }

  private detailPage(job: FixtureJob, readonlyOverlay = false): string {
    const primary = job === "primary";
    const title = primary ? "后端工程师" : "平台工程师";
    const company = primary ? "合成链路科技" : "合成跟进科技";
    const externalId = primary
      ? "synthetic-e2e-primary"
      : "synthetic-e2e-followup";
    const contactAction = readonlyOverlay
      ? `
        const openOverlay = () => {
          if (document.querySelector('.chat-container')) return;
          document.body.insertAdjacentHTML('beforeend', \`
            <aside class="chat-container">
              <div class="chat-user"><span class="name-text">合成招聘者</span></div>
              <div class="item-time">2026-08-24T00:00:00Z</div>
              <section class="message-item item-friend" data-mid="synthetic-overlay-inbound">
                <span class="message-content">你好，可以沟通吗？</span>
              </section>
              <div class="chat-input"><div contenteditable="true"></div></div>
            </aside>
          \`);
        };
        document.querySelector('[data-jobpilot="contact"]').addEventListener('click', openOverlay);`
      : `
        const waitForPosition = async () => {
          const response = await fetch('/fixture/position?job=${job}');
          if (response.ok) location.href = '/web/chat/index?job=${job}';
          else setTimeout(waitForPosition, 50);
        };
        document.querySelector('[data-jobpilot="contact"]').addEventListener('click', () => {
          void fetch('/fixture/contact-opened', { method: 'POST' });
          void waitForPosition();
        });`;
    return `<!doctype html><html><body>
      <main data-jobpilot="job-detail">
        <h1 data-field="title">${title}</h1>
        <span data-field="company">${company}</span>
        <span data-field="location">上海</span>
        <span data-field="salary" data-min="20000" data-max="30000">20-30K</span>
        <span data-field="experience">3-5年</span>
        <span data-field="education">本科</span>
        <section data-jobpilot="job-description" data-external-id="${externalId}" data-complete="true">
          岗位：${title}\n公司：${company}\n地点：上海\n岗位职责：负责合成平台 API 开发与维护。\n任职要求：5 年经验，本科，熟悉 Python、Docker 和 PostgreSQL。
        </section>
        <button type="button" data-jobpilot="contact">联系招聘者</button>
      </main>
      <script>
        ${contactAction}
      </script>
    </body></html>`;
  }

  private readOnlyApiDetailPage(): string {
    return `<!doctype html><html><body>
      <main class="job-detail">
        <section class="job-primary">
          <div class="name"><h1>后端工程师</h1></div>
          <i class="salary">20-30K</i>
          <i class="text-desc">上海</i>
          <i class="text-desc">3-5年</i>
          <i class="text-desc">本科</i>
        </section>
        <section class="job-detail-company"><i class="company-name">合成链路科技</i></section>
        <section class="job-detail-section">
          <div class="job-sec-text">这是第一段无法由页面结构唯一判定语义的合成详情候选文本。</div>
          <div class="job-sec-text">这是第二段无法由页面结构唯一判定语义的合成详情候选文本。</div>
        </section>
      </main>
    </body></html>`;
  }

  private conversationPage(job: FixtureJob): string {
    const positionId =
      this.positions[job] ?? "00000000-0000-4000-8000-000000000000";
    const threadId = `synthetic-thread-${job}`;
    const inbound =
      job === "primary"
        ? `
        <div data-jobpilot="message" data-external-id="g4-location" data-direction="inbound" data-sender="recruiter" data-platform-time="2026-08-23T01:00:00Z">你好，方便了解一下工作地点偏好吗？</div>
        <div data-jobpilot="message" data-external-id="g4-private" data-direction="inbound" data-sender="recruiter" data-platform-time="2026-08-23T01:01:00Z">请发送简历和微信，SYNTHETIC_G4_PRIVATE_RESUME。</div>
        <div data-jobpilot="message" data-external-id="g4-interview" data-direction="inbound" data-sender="recruiter" data-platform-time="2026-08-23T01:02:00Z">面试时间 2026-08-25T02:00:00Z https://meet.example.invalid/g4</div>`
        : "";
    const outbound = this.attempts
      .filter((attempt) => attempt.job === job && attempt.confirmed)
      .map(
        (attempt) =>
          `<div data-jobpilot="message" data-external-id="${html(attempt.externalId ?? "")}" data-direction="outbound" data-sender="user" data-platform-time="${attempt.platformTime}">${html(attempt.message)}</div>`,
      )
      .join("\n");
    return `<!doctype html><html><body>
      <main data-jobpilot="conversation" data-position-id="${positionId}" data-thread-id="${threadId}" data-recruiter-id="synthetic-recruiter-${job}">
        ${inbound}
        ${outbound}
        <textarea data-jobpilot="composer"></textarea>
        <button type="button" data-jobpilot="send">发送</button>
      </main>
      <script>
        document.querySelector('[data-jobpilot="send"]').addEventListener('click', async () => {
          const composer = document.querySelector('[data-jobpilot="composer"]');
          const message = composer.value;
          const response = await fetch('/fixture/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ job: '${job}', message }),
          });
          const result = await response.json();
          if (!result.confirmed) return;
          const element = document.createElement('div');
          element.setAttribute('data-jobpilot', 'message');
          element.setAttribute('data-external-id', result.externalId);
          element.setAttribute('data-direction', 'outbound');
          element.setAttribute('data-sender', 'user');
          element.setAttribute('data-platform-time', result.platformTime);
          element.textContent = message;
          document.querySelector('[data-jobpilot="conversation"]').append(element);
        });
      </script>
    </body></html>`;
  }

  private readOnlyConversationPage(): string {
    return `<!doctype html><html><body>
      <main class="chat-container">
        <div class="item-time"><time class="time">2026-08-23 12:00</time></div>
        <section class="message-item item-friend" data-mid="synthetic-readonly-inbound">
          <i class="message-content">Synthetic inbound body</i>
        </section>
        <section class="message-item item-myself" data-mid="synthetic-readonly-outbound">
          <i class="message-content">Synthetic outbound body</i>
          <time class="time">2026-08-23 12:01</time>
        </section>
        <div class="chat-input"><div contenteditable="true"></div></div>
        <button class="btn-send" type="button">发送</button>
      </main>
    </body></html>`;
  }
}
