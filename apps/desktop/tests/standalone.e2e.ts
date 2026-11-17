import { _electron as electron, test, expect } from "@playwright/test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import net from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { ElectronApplicationOwner } from "./electron-application-owner";
import { BossFixtureServer } from "./fixture-server";

const candidate = process.env.JOBPILOT_STANDALONE_CANDIDATE;
const root = process.env.JOBPILOT_STANDALONE_EVIDENCE;
const origin = "http://127.0.0.1:18098";
let activeFixture: BossFixtureServer | undefined;
test.afterEach(async () => { await activeFixture?.close(); activeFixture = undefined; });

test("standalone packaged lifecycle and local data", async () => {
  test.skip(
    !candidate || !root,
    "Use scripts/spec006.py accept with an isolated candidate",
  );
  const userData = path.join(root!, "jobpilot-spec006-user-data");
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  const fixture = new BossFixtureServer();
  activeFixture = fixture;
  await fixture.start();
  const executable =
    process.env.JOBPILOT_STANDALONE_LAUNCHER ??
    path.join(candidate!, "Contents/MacOS/JobPilotCompanion");
  const evidence: Record<string, unknown> = {
    realBossWrites: 0,
    candidate,
    seed: process.env.JOBPILOT_TEST_SEED,
  };
  const diagnose = (event: string) => appendFileSync(
    path.join(root!, "lifecycle-diagnostics.log"), `${new Date().toISOString()} ${event}\n`,
  );
  const launch = async () =>
    new ElectronApplicationOwner(
      await electron.launch({
        executablePath: executable,
        env: {
          PATH: "/usr/bin:/bin",
          HOME: process.env.HOME!,
          LANG: "en_US.UTF-8",
          JOBPILOT_DESKTOP_TEST_MODE: "1",
          JOBPILOT_DESKTOP_TEST_USER_DATA: userData,
          JOBPILOT_STANDALONE_TEST_PORT: "18098",
          JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN: fixture.origin,
          JOBPILOT_BOSS_WRITES_ENABLED: "1",
        },
      }),
    );
  const started = Date.now();
  let positionId = "";
  let messageFlowError: unknown;
  const owner = await launch();
  owner.application.process().stderr?.on("data", (chunk: Buffer) => diagnose(chunk.toString()));
  owner.application.process().on("exit", (code, signal) => diagnose(`process-exit ${code} ${signal}`));
  owner.application.on("close", () => diagnose("application-close"));
  await owner.run(async () => {
    try {
    const page = await owner.application.firstWindow();
    await owner.application.evaluate(({ app }) => {
      const require = process.getBuiltinModule("module").createRequire(app.getAppPath() + "/dist/src/main.js");
      const { ConnectorPageScheduler } = require("./connector-runtime.js");
      const original = ConnectorPageScheduler.prototype.poll;
      const counts: Record<string, { ran: number; skipped: number }> = {};
      (globalThis as unknown as { __spec006SchedulerCounts: typeof counts }).__spec006SchedulerCounts = counts;
      ConnectorPageScheduler.prototype.poll = async function (kind: string, isCurrent: () => boolean, task: () => Promise<unknown>) {
        const result = await original.call(this, kind, isCurrent, task);
        const count = counts[kind] ??= { ran: 0, skipped: 0 };
        count[result.ran ? "ran" : "skipped"] += 1;
        return result;
      };
    });
    diagnose(`first-window ${page.url()}`);
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) diagnose(`navigation ${frame.url()}`); });
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, { timeout: 60000 });
    diagnose("product-url-ready");
    evidence.firstLaunchMs = Date.now() - started;
    const duplicate = spawn(executable, [], {
      env: {
        PATH: "/usr/bin:/bin",
        HOME: process.env.HOME!,
        JOBPILOT_DESKTOP_TEST_MODE: "1",
        JOBPILOT_DESKTOP_TEST_USER_DATA: userData,
        JOBPILOT_STANDALONE_TEST_PORT: "18098",
        JOBPILOT_BOSS_WRITES_ENABLED: "0",
      },
      stdio: "ignore",
    });
    const duplicateCode = await new Promise<number | null>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          duplicate.kill();
          reject(new Error("duplicate_did_not_exit"));
        }, 10000);
        duplicate.once("exit", (code) => {
          clearTimeout(timer);
          resolve(code);
        });
        duplicate.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
      },
    );
    expect(duplicateCode).toBe(0);
    diagnose("single-instance-passed");

    await expect(
      page.getByRole("heading", { name: "岗位", exact: true }),
    ).toBeVisible();
    const outerBoundary = await owner.application.evaluate(({ app }, source) => {
      let sourceDenied = false;
      let sourceError = "";
      try { process.getBuiltinModule("fs").readFileSync(source); } catch (error) {
        sourceError = String(error);
        sourceDenied = ["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "");
      }
      return { sourceDenied, sourceError, noSandbox: app.commandLine.hasSwitch("no-sandbox") };
    }, path.resolve("../../README.md"));
    expect(outerBoundary).toMatchObject({ sourceDenied: true, noSandbox: false });
    evidence.outerBoundary = outerBoundary;
    const api = page.request;
    expect((await api.get(origin + "/api/health/ready")).ok()).toBeTruthy();
    expect((await api.get(origin + "/api/not-a-route")).status()).toBe(404);
    expect((await api.get(origin + "/__desktop/identity")).status()).toBe(403);
    expect((await api.get(origin + "/api/profile", {
      headers: { Host: "evil.invalid" },
    })).status()).toBe(403);
    expect(
      (
        await api.get(origin + "/api/profile", {
          headers: { Origin: "https://evil.invalid" },
        })
      ).status(),
    ).toBe(403);
    expect(
      (await api.get(origin + "/runtime/standalone.json")).headers()[
        "content-type"
      ],
    ).not.toContain("json");
    const profile = {
      target_roles: [{ name: "后端工程师", source: "user" }],
      skills: [{ name: "Python", status: "possessed", source: "user" }],
      total_years: 3,
      projects: [],
      education: [],
      preferences: {},
      field_sources: {},
    };
    expect(
      (await api.put(origin + "/api/profile", { data: profile })).ok(),
    ).toBeTruthy();
    const created = await api.post(origin + "/api/evaluations", {
      headers: {
        "Idempotency-Key":
          "standalone-" + String(process.env.JOBPILOT_TEST_SEED),
      },
      data: {
        jd_text:
          "岗位：后端工程师\n公司：合成科技\n地点：上海\n岗位职责：负责平台 API 设计与开发\n任职要求：熟悉 Python、Docker 和 PostgreSQL，3 年经验",
      },
    });
    expect(created.status()).toBe(202);
    const job = (await created.json()) as {
      job_id: string;
      position_id: string;
    };
    positionId = job.position_id;
    await expect
      .poll(
        async () =>
          (
            (await (
              await api.get(origin + "/api/evaluations/" + job.job_id)
            ).json()) as { status: string }
          ).status,
        { timeout: 30000 },
      )
      .toBe("succeeded");
    for (const stage of ["applied", "interviewing", "offered", "rejected", "offered"]) {
      expect(
        (
          await api.patch(
            origin + "/api/positions/" + positionId + "/tracking",
            { data: { application_status: stage } },
          )
        ).ok(),
      ).toBeTruthy();
    }
    const frontendErrors: string[] = [];
    page.on("pageerror", (error) => frontendErrors.push(error.message));
    for (const [route, heading] of [
      ["/", "岗位"],
      ["/?tab=applications", "岗位"],
      ["/automation/conversations?tab=chats", "消息"],
      ["/automation/calendar", "日程"],
      ["/profile", "我的资料"],
      ["/automation/settings", "设置"],
    ] as const) {
      await page.goto(origin + route);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await expect(page.locator(".el-alert--error, .el-result__icon .icon-error")).toHaveCount(0);
      if (route.includes("applications")) {
        const row = page.locator(`a.position-row[href='/positions/${positionId}']`);
        await expect(row).toBeVisible();
        await expect(row).toContainText("已获 Offer");
      } else if (route.includes("conversations")) {
        await expect(page.getByPlaceholder("搜索聊天内容")).toBeVisible();
        await expect(page.getByText("暂无沟通记录", { exact: true })).toBeVisible();
      } else if (route === "/profile") {
        await expect(page.getByPlaceholder("后端工程师, AI 工程师")).toHaveValue("后端工程师");
      } else if (route.includes("settings")) {
        await expect(page.getByRole("button", { name: "开始求职助手", exact: true })).toBeVisible();
      } else if (route.includes("calendar")) {
        await page.getByText("月", { exact: true }).click();
        await expect(page.getByRole("radio", { name: "月", exact: true })).toBeChecked();
        await expect(page.getByText("月视图", { exact: true })).toBeVisible();
      }
    }
    expect(frontendErrors).toEqual([]);
    fixture.setPosition("primary", positionId);
    expect((await api.post(origin + "/api/automation/search-tasks", { data: {
      name: "独立包合成搜索条件", keywords: ["后端"], city: "上海", excluded_companies: [], enabled: true,
    } })).ok()).toBeTruthy();
    expect((await api.post(origin + "/api/automation/templates", { data: {
      kind: "outreach", name: "合成只读验收模板", body: "你好，我熟悉 {{skill}}。", tone: "简洁",
      forbidden_terms: [], approved: true, enabled: true,
    } })).ok()).toBeTruthy();
    expect((await api.put(origin + "/api/automation/settings", { data: {
      risk_acknowledged: true, timezone: "Asia/Shanghai", window_start: "00:00", window_end: "23:59",
      minimum_score: 75, minimum_coverage: 0.6, daily_evaluation_limit: 50, daily_contact_limit: 20,
      daily_provider_request_limit: 200, daily_token_limit: 1000000, daily_cost_limit_usd: 10,
      run_page_limit: 5, run_job_limit: 10, run_action_limit: 20, run_duration_seconds: 1800,
    } })).ok()).toBeTruthy();
    expect((await api.post(origin + "/api/automation/settings/connector", { data: { enabled: true } })).ok()).toBeTruthy();
    await page.evaluate(async () => (window as unknown as { jobpilotDesktop: { openBoss(): Promise<void> } }).jobpilotDesktop.openBoss());
    await expect.poll(() => owner.application.windows().some(window => window.url().startsWith(fixture.origin))).toBe(true);
    const boss = owner.application.windows().find(window => window.url().startsWith(fixture.origin))!;
    const nativeBoundaries = await owner.application.evaluate(({ BrowserWindow }, origins) => {
      const windows = BrowserWindow.getAllWindows();
      const product = windows.find(window => window.webContents.getURL().startsWith(origins.product))!;
      const bossWindow = windows.find(window => window.webContents.getURL().startsWith(origins.fixture))!;
      return {
        separated: product.webContents.session !== bossWindow.webContents.session,
        preferences: [product, bossWindow].map(window => {
          const preferences = (window.webContents as typeof window.webContents & {
            getLastWebPreferences(): Electron.WebPreferences;
          }).getLastWebPreferences();
          return { sandbox: preferences.sandbox, nodeIntegration: preferences.nodeIntegration, contextIsolation: preferences.contextIsolation };
        }),
      };
    }, { product: origin, fixture: fixture.origin });
    expect(nativeBoundaries).toEqual({ separated: true, preferences: [
      { sandbox: true, nodeIntegration: false, contextIsolation: true },
      { sandbox: true, nodeIntegration: false, contextIsolation: true },
    ] });
    evidence.nativeBoundaries = nativeBoundaries;
    // Enabling the assistant schedules its normal search; let that owned
    // navigation finish before manually visiting the synthetic conversation.
    await expect.poll(async () => {
      const runs = await (await api.get(origin + "/api/automation/runs")).json();
      return runs.length > 0 && runs.every((run: { status: string }) => run.status === "completed");
    }, { timeout: 30000 }).toBe(true);
    await boss.goto(fixture.origin + "/web/geek/chat");
    try {
    await expect.poll(async () => (await (await api.get(origin + "/api/automation/calendar")).json()).length, { timeout: 20000 }).toBe(1);
    const calendar = await (await api.get(origin + "/api/automation/calendar")).json();
    expect(calendar[0]).toMatchObject({ position_id: positionId, status: "pending" });
    await page.goto(origin + "/automation/conversations?tab=chats");
    await expect(page.getByText("请发送简历和微信，SYNTHETIC_G4_PRIVATE_RESUME。", { exact: true })).toBeVisible();
    await page.goto(origin + "/automation/calendar");
    await expect(page.getByRole("button", { name: "由我确认", exact: true })).toBeVisible();
    expect(fixture.sendAttempts()).toHaveLength(0);
    evidence.syntheticMessageCalendar = { pendingEvents: calendar.length, fixtureSends: fixture.sendAttempts().length };
    evidence.schedulerCounts = await owner.application.evaluate(() =>
      (globalThis as unknown as { __spec006SchedulerCounts: unknown }).__spec006SchedulerCounts,
    );
    } catch (error) {
      messageFlowError = error;
      evidence.syntheticMessageCalendarFailure = String(error);
      evidence.schedulerCounts = await owner.application.evaluate(() =>
        (globalThis as unknown as { __spec006SchedulerCounts: unknown }).__spec006SchedulerCounts,
      );
      evidence.bossFixture = {
        url: boss.url(),
        messages: await boss.locator('[data-jobpilot="message"]').count(),
        visibleMessages: await boss.locator('[data-jobpilot="message"]:visible').count(),
        fixtureSends: fixture.sendAttempts().length,
      };
      await boss.screenshot({ path: path.join(root!, "message-failure.png") });
    }
    const stop = await api.post(origin + "/api/automation/emergency-stop", {
      data: { stopped: true },
    });
    expect(stop.ok()).toBeTruthy();
    expect(await stop.json()).toMatchObject({ enabled: false, emergency_stopped: true });
    const replay = await api.post(origin + "/api/evaluations", {
      headers: { "Idempotency-Key": "standalone-" + String(process.env.JOBPILOT_TEST_SEED) },
      data: { jd_text: "岗位：后端工程师\n公司：合成科技\n地点：上海\n岗位职责：负责平台 API 设计与开发\n任职要求：熟悉 Python、Docker 和 PostgreSQL，3 年经验" },
    });
    expect((await replay.json()).job_id).toBe(job.job_id);
    await owner.application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.close(),
    );
    expect(
      await owner.application.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.isVisible(),
      ),
    ).toBe(false);
    await owner.application.evaluate(() =>
      (
        globalThis as unknown as {
          __jobpilotDesktopTest: { invokeTray(label: string): boolean };
        }
      ).__jobpilotDesktopTest.invokeTray("打开 JobPilot"),
    );
    const parentPid = owner.application.process().pid;
    const processRows = execFileSync("/bin/ps", ["-axo", "pid=,ppid=,comm="], {
      encoding: "utf8",
    }).split("\n");
    const ownedBackend = processRows
      .map((row) => row.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/u))
      .find(
        (row) =>
          row &&
          Number(row[2]) === parentPid &&
          row[3]!.endsWith("/jobpilot-backend"),
      );
    expect(ownedBackend).toBeTruthy();
    process.kill(Number(ownedBackend![1]), "SIGKILL");
    await expect(
      page.getByText("本地服务意外退出，请重试。已保存的数据不会被删除。"),
    ).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, { timeout: 60000 });
    await page.screenshot({ path: path.join(root!, "home.png") });
    await owner.waitForCloseAfter(
      () =>
        owner.application.evaluate(() => {
          (
            globalThis as unknown as {
              __jobpilotDesktopTest: { invokeTray(label: string): boolean };
            }
          ).__jobpilotDesktopTest.invokeTray("退出 JobPilot");
        }),
      { timeoutMs: 30000 },
    );
    } catch (error) {
      diagnose(`primary-failure ${String(error)}`);
      throw error;
    }
  });
  await expect
    .poll(async () => {
      try {
        await fetch(origin + "/api/health/live");
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  const second = await launch();
  await second.run(async () => {
    const page = await second.application.firstWindow();
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, { timeout: 60000 });
    const detail = (await (
      await page.request.get(origin + "/api/positions/" + positionId)
    ).json()) as { application_status: string };
    expect(detail.application_status).toBe("offered");
    await second.waitForCloseAfter(
      () =>
        second.application.evaluate(() => {
          (
            globalThis as unknown as {
              __jobpilotDesktopTest: { invokeTray(label: string): boolean };
            }
          ).__jobpilotDesktopTest.invokeTray("退出 JobPilot");
        }),
      { timeoutMs: 30000 },
    );
  });
  const server = net.createServer();
  await new Promise<void>((resolve) =>
    server.listen(18098, "127.0.0.1", resolve),
  );
  try {
    const occupied = await launch();
    await occupied.run(async () => {
      const page = await occupied.application.firstWindow();
      await expect(page.getByText(/本机端口被占用/)).toBeVisible({
        timeout: 10000,
      });
      expect(server.listening).toBe(true);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  evidence.lifecycle = [
    "first-start",
    "single-instance",
    "read-write",
    "evaluation",
    "four-stages",
    "tray-close",
    "safe-quit",
    "restart",
    "port-conflict",
    "backend-crash-retry",
  ];
  writeFileSync(
    path.join(root!, "packaged-evidence.json"),
    JSON.stringify(evidence, null, 2),
  );
  if (messageFlowError) throw messageFlowError;
});
