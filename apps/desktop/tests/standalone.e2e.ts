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
      ["/automation/settings", "求职助手"],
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

test("legacy goal compatibility in chat and desktop model settings", async () => {
  test.skip(
    !candidate || !root,
    "Use scripts/spec006.py accept with an isolated candidate",
  );
  const { createServer } = await import("node:http");
  const fixture = new BossFixtureServer();
  activeFixture = fixture;
  await fixture.start();
  const userData = path.join(root!, "jobpilot-spec006-goal-user-data-4");
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  const executable =
    process.env.JOBPILOT_STANDALONE_LAUNCHER ??
    path.join(candidate!, "Contents/MacOS/JobPilotCompanion");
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
          JOBPILOT_BOSS_WRITES_ENABLED: "0",
        },
      }),
    );
  const quit = async (owner: Awaited<ReturnType<typeof launch>>) =>
    owner.waitForCloseAfter(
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
  const modelRequests: Record<string, unknown>[] = [];
  const model = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const input = JSON.parse(body) as {
      messages?: { role: string; content: string }[];
    };
    const payload = JSON.parse(
      input.messages?.find((item) => item.role === "user")?.content ?? "{}",
    ) as Record<string, unknown>;
    modelRequests.push(payload);
    const output = payload.test
      ? { ok: true }
      : {
          action: "propose_plan",
          summary: "合成模型根据目标提出计划",
          scope: { keywords: ["Python"], city: "上海", excluded_companies: [] },
        };
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(output) } }],
        usage: { prompt_tokens: 30, completion_tokens: 30 },
      }),
    );
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  const modelPort = (model.address() as import("node:net").AddressInfo).port;
  let goalId = "";
  try {
    const first = await launch();
    await first.run(async () => {
      const page = await first.application.firstWindow();
      await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, {
        timeout: 60000,
      });
      expect(
        (
          await page.request.put(origin + "/api/profile", {
            data: {
              target_roles: [{ name: "后端工程师", source: "user" }],
              skills: [{ name: "Python", status: "possessed", source: "user" }],
              total_years: 3,
              projects: [],
              education: [],
              preferences: {},
              field_sources: {},
            },
          })
        ).ok(),
      ).toBeTruthy();
      // Seed a legacy goal through its retained API, then exercise its mapped chat UI.
      const created = await page.request.post(origin + "/api/goals", {
        data: { text: "上海 Python 岗位，合成验收目标" },
      });
      expect(created.ok()).toBe(true);
      goalId = (await created.json()).id;
      await page.goto(origin + `/chat?id=${goalId}`);
      await expect(page.getByRole("button", { name: "切换会话列表" })).toBeVisible();
      await expect(page.locator(".chat-header")).not.toContainText("示例回复");
      await expect(
        page.getByRole("button", { name: "确认计划并开始" }),
      ).toBeVisible({ timeout: 20000 });
      await page
        .getByText("我确认此范围及平台使用风险，仅授权计划中的搜索和评估，不授权发送消息。", { exact: true })
        .click();
      await expect(page.getByRole("checkbox")).toBeChecked();
      await page.getByRole("button", { name: "确认计划并开始" }).click();
      await page
        .getByRole("button", { name: "打开 BOSS", exact: true })
        .click();
      await expect
        .poll(
          async () => {
            const goals = await (
              await page.request.get(origin + "/api/goals")
            ).json();
            goalId = goals[0].id;
            return goals[0].status;
          },
          { timeout: 45000 },
        )
        .toBe("completed");
      const original = (
        await (await page.request.get(origin + "/api/goals")).json()
      )[0];
      expect(original.position_ids.length).toBeGreaterThan(0);
      expect((await page.request.post(origin + `/api/goals/${goalId}/feedback`, {
        data: { text: "这些岗位不合适，希望平台工程方向" },
      })).ok()).toBe(true);
      await expect
        .poll(
          async () => {
            const current = (
              await (await page.request.get(origin + "/api/goals")).json()
            )[0];
            return current.observations.find(
              (item: { action: string }) => item.action === "search",
            )?.scope?.keywords;
          },
          { timeout: 15000 },
        )
        .toEqual(["Python 后端"]);
      await page.getByRole("button", { name: "暂停", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "继续", exact: true }),
      ).toBeVisible();
      await page.screenshot({ path: path.join(root!, "goal-paused.png") });
      await page.goto(origin + "/settings/models");
      await page
        .locator(".el-select__wrapper")
        .filter({ has: page.getByRole("combobox", { name: "模型模式" }) })
        .click();
      await page.getByRole("option", { name: "真实模型（OpenAI-compatible）" }).click();
      await page
        .getByLabel("模型服务地址")
        .fill(`http://127.0.0.1:${modelPort}`);
      await page.getByLabel("模型 API Key").fill("synthetic-spec007-key");
      await page.getByRole("button", { name: "测试连接", exact: true }).click();
      await expect(
        page.getByText("连接成功。保存后重启应用生效。"),
      ).toBeVisible();
      await page.getByRole("button", { name: "保存模型设置" }).click();
      await expect(page.getByLabel("模型 API Key")).toHaveValue("");
      const publicConfig = await (
        await page.request.get(origin + "/api/model-settings")
      ).text();
      expect(publicConfig).not.toContain("synthetic-spec007-key");
      expect(
        (
          await page.request.put(origin + "/api/model-settings", {
            headers: { Origin: "https://evil.invalid" },
            data: { provider: "fake" },
          })
        ).status(),
      ).toBe(403);
      await page.screenshot({ path: path.join(root!, "model-settings-saved.png") });
      await quit(first);
    });
    const second = await launch();
    await second.run(async () => {
      const page = await second.application.firstWindow();
      await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, {
        timeout: 60000,
      });
      const goal = (
        await (await page.request.get(origin + "/api/goals")).json()
      )[0];
      expect(goal.id).toBe(goalId);
      expect(goal.status).toBe("paused");
      expect(goal.mode).toBe("real");
      expect(
        (await (await page.request.get(origin + "/api/config/provider")).json())
          .using_fake,
      ).toBe(false);
      await page.goto(origin + `/chat?id=${goalId}`);
      await page.getByRole("button", { name: "继续", exact: true }).click();
      await expect(page.getByText("合成模型根据目标提出计划")).toBeVisible({
        timeout: 20000,
      });
      expect(
        modelRequests.some(
          (payload) =>
            payload.goal &&
            Array.isArray(payload.feedback) &&
            payload.feedback.length > 0,
        ),
      ).toBe(true);
      await page.screenshot({
        path: path.join(root!, "goal-model-restarted.png"),
      });
      await quit(second);
    });
    writeFileSync(
      path.join(root!, "goal-evidence.json"),
      JSON.stringify(
        {
          goalId,
          realBossWrites: 0,
          paidModelRequests: 0,
          syntheticModelRequests: modelRequests.length,
          pausedAfterRestart: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      model.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

// Spec 008: scoped settings acceptance; no Agent or recruiting actions.
test("standalone settings navigation and model discovery", async () => {
  test.skip(!candidate || !root, "Use an isolated standalone candidate");
  const { createServer } = await import("node:http");
  const fixture = new BossFixtureServer();
  activeFixture = fixture;
  await fixture.start();
  const userData = path.join(root!, `jobpilot-spec006-settings-${Date.now()}`);
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  const requests: { method: string | undefined; path: string | undefined }[] = [];
  const service = createServer(async (request, response) => {
    requests.push({ method: request.method, path: request.url });
    response.setHeader("content-type", "application/json");
    if (request.headers.authorization !== "Bearer synthetic-spec008-key") {
      response.writeHead(401); response.end('{}'); return;
    }
    if (request.method === "GET" && request.url === "/v1/models") {
      response.end(JSON.stringify({data:[{id:"synthetic/model-a"},{id:"synthetic/model-b"}]})); return;
    }
    let body = ""; for await (const chunk of request) body += String(chunk);
    const payload = JSON.parse(body);
    if (payload.model !== "synthetic/model-b") { response.writeHead(400); response.end('{}'); return; }
    response.end(JSON.stringify({ choices:[{message:{content:'{"ok":true}'}}], usage:{prompt_tokens:8,completion_tokens:4} }));
  });
  await new Promise<void>(resolve => service.listen(0, "127.0.0.1", resolve));
  const port = (service.address() as net.AddressInfo).port;
  try {
    const owner = new ElectronApplicationOwner(await electron.launch({
      executablePath: process.env.JOBPILOT_STANDALONE_LAUNCHER ?? path.join(candidate!, "Contents/MacOS/JobPilotCompanion"),
      env: { PATH:"/usr/bin:/bin", HOME:process.env.HOME!, LANG:"en_US.UTF-8", JOBPILOT_DESKTOP_TEST_MODE:"1", JOBPILOT_DESKTOP_TEST_USER_DATA:userData, JOBPILOT_STANDALONE_TEST_PORT:"18098", JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN:fixture.origin, JOBPILOT_BOSS_WRITES_ENABLED:"0" },
    }));
    await owner.run(async () => {
      const page = await owner.application.firstWindow();
      await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, {timeout:60000});
      await page.setViewportSize({width:1440,height:1000});
      const sidebar = page.locator('.sidebar');
      await sidebar.locator('.el-sub-menu__title').click();
      await sidebar.getByRole('menuitem',{name:'模型',exact:true}).click();
      await expect(page).toHaveURL(origin + '/settings/models');
      await expect(page.getByRole('heading',{name:'模型',exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'开始求职助手',exact:true})).toHaveCount(0);
      await expect(page.getByRole('button',{name:/DeepSeek/})).toHaveCount(0);
      const rejectedHeaders: Record<string, string>[] = [{Origin:'https://untrusted.invalid'}, {Host:'untrusted.invalid'}, {'Sec-Fetch-Site':'cross-site'}];
      for (const headers of rejectedHeaders) {
        const denied = await page.request.post(origin + '/api/model-settings/models', {
          headers,
          data: {base_url:`http://127.0.0.1:${port}/v1`, api_key:'synthetic-spec008-key'},
        });
        expect(denied.status()).toBe(403);
      }
      expect(requests).toHaveLength(0);
      await page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:'模型模式'})}).click();
      await page.getByRole('option',{name:'真实模型（OpenAI-compatible）'}).click();
      await page.getByLabel('模型服务地址').fill(`http://127.0.0.1:${port}/v1`);
      await page.getByLabel('模型 API Key').fill('synthetic-spec008-key');
      await page.getByRole('button',{name:'获取模型',exact:true}).click();
      await expect(page.getByText('已获取 2 个模型。')).toBeVisible();
      await page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:'模型名称'})}).click();
      await page.getByRole('combobox',{name:'模型名称'}).fill('manual/acceptance-model');
      await page.getByRole('combobox',{name:'模型名称'}).press('Enter');
      await expect(page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:'模型名称'})})).toContainText('manual/acceptance-model');
      await page.locator('.el-select__wrapper').filter({has:page.getByRole('combobox',{name:'模型名称'})}).click();
      await page.getByRole('option',{name:'synthetic/model-b',exact:true}).click();
      await page.getByRole('button',{name:'测试连接',exact:true}).click();
      await expect(page.getByText('连接成功。保存后重启应用生效。')).toBeVisible();
      await page.getByRole('button',{name:'保存模型设置',exact:true}).click();
      await expect(page.getByLabel('模型 API Key')).toHaveValue('');
      const saved=await (await page.request.get(origin+'/api/model-settings')).json();
      expect(saved.model).toBe('synthetic/model-b'); expect(saved.configured).toBe(true);
      expect(JSON.stringify(saved)).not.toContain('synthetic-spec008-key');
      await page.screenshot({path:path.join(root!,'settings-model-wide.png')});
      for (const [title, route] of [['求职助手','assistant'],['消息模板','templates'],['通用','general']] as const) {
        await sidebar.getByRole('menuitem',{name:title,exact:true}).click();
        await expect(page).toHaveURL(origin+'/settings/'+route);
        await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
        await expect(page.getByRole('region',{name:'模型设置'})).toHaveCount(0);
        if(route!=='assistant') await expect(page.getByRole('button',{name:'开始求职助手',exact:true})).toHaveCount(0);
        await page.screenshot({path:path.join(root!,`settings-${route}.png`)});
      }
      await page.goBack(); await expect(page).toHaveURL(origin+'/settings/templates');
      await page.goForward(); await expect(page).toHaveURL(origin+'/settings/general');
      await page.goto(origin+'/automation/settings'); await expect(page).toHaveURL(origin+'/settings/assistant');
      await page.goto(origin+'/settings/models'); await page.reload();
      await expect(page.getByRole('heading',{name:'模型',exact:true})).toBeVisible();
      await page.setViewportSize({width:390,height:844});
      await page.getByRole('button',{name:'打开导航'}).click();
      const drawer=page.locator('.navigation-drawer');
      await drawer.getByRole('menuitem',{name:'消息模板',exact:true}).click();
      await expect(page).toHaveURL(origin+'/settings/templates');
      await expect(drawer).not.toBeVisible();
      await page.getByRole('button',{name:'打开导航'}).click();
      await drawer.getByRole('menuitem',{name:'模型',exact:true}).click();
      await expect(page).toHaveURL(origin+'/settings/models');
      await expect(drawer).not.toBeVisible();
      await expect(page.getByRole('button',{name:'获取模型',exact:true})).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({path:path.join(root!,'settings-model-narrow.png')});
      await owner.waitForCloseAfter(()=>owner.application.evaluate(()=>{
        (globalThis as unknown as {__jobpilotDesktopTest:{invokeTray(label:string):boolean}}).__jobpilotDesktopTest.invokeTray('退出 JobPilot');
      }),{timeoutMs:30000});
    });
    writeFileSync(path.join(root!,'settings-evidence.json'),JSON.stringify({requests,realBossWrites:0,paidModelRequests:0,selectedModel:'synthetic/model-b',viewportWidths:[1440,390]},null,2));
  } finally {
    await new Promise<void>((resolve,reject)=>service.close(error=>error?reject(error):resolve()));
  }
});

// Spec 009: a single scoped conversation acceptance path, synthetic data only.
test("agent chat responsive resize", async () => {
  test.skip(!candidate || !root, "Use scripts/spec006.py accept --grep '^agent chat responsive resize$'");
  const seed = (process.env.JOBPILOT_TEST_SEED ?? "responsive").replace(/[^a-z0-9_-]/gi, "_");
  const userData = path.join(root!, `jobpilot-spec006-responsive-${seed}`);
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  const fixture = new BossFixtureServer();
  activeFixture = fixture;
  await fixture.start();
  const owner = new ElectronApplicationOwner(await electron.launch({
    executablePath: process.env.JOBPILOT_STANDALONE_LAUNCHER ?? path.join(candidate!, "Contents/MacOS/JobPilotCompanion"),
    env: {
      PATH: "/usr/bin:/bin", HOME: process.env.HOME!, LANG: "en_US.UTF-8",
      JOBPILOT_DESKTOP_TEST_MODE: "1", JOBPILOT_DESKTOP_TEST_USER_DATA: userData,
      JOBPILOT_STANDALONE_TEST_PORT: "18098", JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN: fixture.origin,
      JOBPILOT_BOSS_WRITES_ENABLED: "0",
    },
  }));
  await owner.run(async () => {
    const page = await owner.application.firstWindow();
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, { timeout: 60000 });
    await page.setViewportSize({ width: 1440, height: 1000 });
    const conversation = await page.request.post(origin + "/api/goals/conversations");
    expect(conversation.ok()).toBe(true);
    const { id } = await conversation.json();
    await page.goto(origin + `/chat?id=${id}`);
    const history = page.locator(".chat-history");
    const toggle = page.getByLabel("切换会话列表");
    const composer = page.getByLabel("发送给求职助手");
    const functionMenu = page.getByRole("menu", { name: "求职功能" });
    await expect(history).toBeVisible();
    await composer.fill(`响应式验收草稿 ${seed}`);
    await page.screenshot({ path: path.join(root!, "chat-responsive-wide.png") });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(history).not.toBeVisible();
    await page.getByLabel("选择求职功能").click();
    await expect(functionMenu.getByRole("menuitem")).toHaveCount(4);
    await page.screenshot({ path: path.join(root!, "chat-responsive-narrow-menu.png") });
    await functionMenu.getByRole("menuitem").first().press("Escape");
    await expect(functionMenu).toHaveCount(0);
    await composer.click();
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(`响应式验收草稿 ${seed}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: path.join(root!, "chat-responsive-narrow.png") });

    await toggle.click();
    await expect(history).toBeVisible();
    await page.setViewportSize({ width: 400, height: 844 });
    await expect(history).toBeVisible();
    await toggle.click();
    await expect(history).not.toBeVisible();
    await page.setViewportSize({ width: 900, height: 1000 });
    await toggle.click();
    await expect(history).toBeVisible();
    await page.setViewportSize({ width: 760, height: 844 });
    await expect(history).not.toBeVisible();
    writeFileSync(path.join(root!, "chat-responsive-evidence.json"), JSON.stringify({
      seed, widths: [1440, 390, 400, 900, 760], breakpoint: 760,
      resizeCollapsedHistory: true, narrowManualToggle: true, composerAccessible: true,
      fixtureSends: fixture.sendAttempts().length,
    }, null, 2));
    await owner.waitForCloseAfter(() => owner.application.evaluate(() => {
      (globalThis as unknown as { __jobpilotDesktopTest: { invokeTray(label: string): boolean } }).__jobpilotDesktopTest.invokeTray("退出 JobPilot");
    }), { timeoutMs: 30000 });
  });
});

test("agent chat history, menus, natural language and permissions", async () => {
  test.skip(!candidate || !root, "Use scripts/spec006.py accept --grep 'agent chat'");
  const { createServer } = await import("node:http");
  const seed = (process.env.JOBPILOT_TEST_SEED ?? "chat").replace(/[^a-z0-9_-]/gi, "_");
  const userData = path.join(root!, `jobpilot-spec006-chat-${seed}`);
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  const fixture = new BossFixtureServer(); activeFixture = fixture; await fixture.start();
  const launch = async () => new ElectronApplicationOwner(await electron.launch({
    executablePath: process.env.JOBPILOT_STANDALONE_LAUNCHER ?? path.join(candidate!, "Contents/MacOS/JobPilotCompanion"),
    env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME!, LANG: "en_US.UTF-8",
      JOBPILOT_DESKTOP_TEST_MODE: "1", JOBPILOT_DESKTOP_TEST_USER_DATA: userData,
      JOBPILOT_STANDALONE_TEST_PORT: "18098", JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN: fixture.origin,
      JOBPILOT_BOSS_WRITES_ENABLED: "0" },
  }));
  const quit = async (owner: Awaited<ReturnType<typeof launch>>) => owner.waitForCloseAfter(() => owner.application.evaluate(() => {
    (globalThis as unknown as { __jobpilotDesktopTest: { invokeTray(label: string): boolean } }).__jobpilotDesktopTest.invokeTray("退出 JobPilot");
  }), { timeoutMs: 30000 });
  const providerPayloads: Record<string, unknown>[] = [];
  const model = createServer(async (request, response) => {
    let body = ""; for await (const chunk of request) body += String(chunk);
    const parsed = JSON.parse(body);
    const payload = JSON.parse(parsed.messages.find((item: { role: string }) => item.role === "user").content);
    providerPayloads.push(payload);
    const output = { action: "answer", turn_intent: "results", summary: `合成续聊 ${seed}`, reply: "已根据本会话仍有效的记录回复。未知信息需要进一步核对。" };
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 40, completion_tokens: 30 } }));
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  const modelPort = (model.address() as import("node:net").AddressInfo).port;
  let gid = "", before: { id: string; sequence: number; body: string }[] = [];
  try {
    const first = await launch();
    await first.run(async () => {
      const page = await first.application.firstWindow();
      await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, { timeout: 60000 });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(origin + "/chat");
      await page.getByRole('menuitem', { name: '岗位', exact: true }).click();
      await expect(page.locator('.goal-panel')).toHaveCount(0);
      await expect(page.getByRole('menuitem', { name: '消息', exact: true })).toBeVisible();
      await page.screenshot({ path: path.join(root!, 'chat-positions.png') });
      await page.getByRole('menuitem', { name: '聊天', exact: true }).click();
      await page.reload();
      await expect(page.getByRole("heading", { name: "一起聊聊下一份工作" })).toBeVisible();
      const functionMenu = page.getByRole("menu", { name: "求职功能" });
      await page.getByLabel("选择求职功能").click();
      await expect(functionMenu.getByRole("menuitem")).toHaveCount(4);
      await page.getByRole("menuitem", { name: "查看求职进展" }).click();
      expect(await (await page.request.get(origin + "/api/goals")).json()).toEqual([]);
      await expect(page.getByLabel("发送给求职助手")).toHaveValue("查看当前求职进展");
      await page.getByLabel("取消功能选择").click();
      await page.getByLabel("发送给求职助手").fill(`想找 Python 岗位 ${seed}`);
      await page.getByRole("button", { name: "发送 ↑" }).click();
      await expect(page.getByText("你希望在哪个城市找岗位？也可以先聊聊求职条件。")).toBeVisible({ timeout: 15000 });
      await page.getByLabel("发送给求职助手").fill("上海");
      await page.getByLabel("发送给求职助手").press("Enter");
      await expect(page.getByRole("button", { name: "确认计划并开始" })).toBeVisible({ timeout: 15000 });
      const goals = await (await page.request.get(origin + "/api/goals")).json(); gid = goals[0].id;
      expect(goals).toHaveLength(1);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "确认计划并开始" }).click();
      await page.getByRole("button", { name: "打开 BOSS", exact: true }).click();
      await expect.poll(async () => (await (await page.request.get(origin + "/api/goals")).json())[0].position_ids.length, { timeout: 45000 }).toBeGreaterThan(0);
      await expect.poll(async () => (await (await page.request.get(origin + "/api/goals")).json())[0].status, { timeout: 15000 }).toBe("waiting_user");
      await page.getByLabel("选择求职功能").click();
      await page.getByRole("menuitem", { name: "查看求职进展" }).click();
      await page.getByRole("button", { name: "发送 ↑" }).click();
      await expect(page.getByText(/当前会话关联/)).toBeVisible({ timeout: 15000 });
      await expect(page.getByLabel("取消功能选择")).toHaveCount(0);
      const snapshot = (await (await page.request.get(origin + "/api/goals")).json())[0];
      expect(snapshot.search_authorized).toBe(true);
      await page.getByLabel("发送给求职助手").fill("当前有哪些结果？");
      await page.getByRole("button", { name: "发送 ↑" }).click();
      await expect.poll(async () => (await (await page.request.get(origin + `/api/goals/${gid}/messages`)).json()).length).toBeGreaterThan(8);
      await expect.poll(async () => (await (await page.request.get(origin + "/api/goals")).json())[0].status, { timeout: 15000 }).toBe("waiting_user");
      await page.getByLabel("选择求职功能").click();
      await page.getByRole("menuitem", { name: "调整求职条件" }).click();
      await page.getByLabel("发送给求职助手").fill("改成北京前端岗位");
      await page.getByRole("button", { name: "发送 ↑" }).click();
      await expect(page.getByRole("button", { name: "确认计划并开始" })).toBeVisible({ timeout: 15000 });
      expect((await (await page.request.get(origin + "/api/goals")).json())[0].search_authorized).toBe(false);
      await page.getByRole("button", { name: "暂停", exact: true }).click();
      await page.getByRole("button", { name: "重命名", exact: true }).click();
      await page.locator('.el-message-box input').fill(`聊天验收 ${seed}`);
      await page.getByRole("button", { name: "确定", exact: true }).click();
      await expect(page.locator('.chat-header')).toContainText(`聊天验收 ${seed}`);
      await page.screenshot({ path: path.join(root!, "chat-wide.png") });
      await page.getByLabel("切换会话列表").click();
      await expect(page.locator('.chat-history')).not.toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByLabel("选择求职功能").click();
      await expect(functionMenu.getByRole("menuitem")).toHaveCount(4);
      await expect(page.getByLabel('发送给求职助手')).toBeVisible();
      await page.screenshot({ path: path.join(root!, 'chat-narrow-menu.png') });
      await functionMenu.getByRole("menuitem").first().press("Escape");
      await expect(functionMenu).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.join(root!, "chat-narrow.png") });
      before = await (await page.request.get(origin + `/api/goals/${gid}/messages`)).json();
      expect(before.map(m => m.sequence)).toEqual(before.map((_, i) => i + 1));
      const settings = await page.request.put(origin + '/api/model-settings', { data: { provider: 'openai-compatible', base_url: `http://127.0.0.1:${modelPort}`, model: 'synthetic-chat', api_key: 'synthetic-local-key', clear_key: false } });
      expect(settings.ok()).toBe(true);
      await quit(first);
    });
    const second = await launch();
    await second.run(async () => {
      const page = await second.application.firstWindow();
      await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:18098\//, { timeout: 60000 });
      await page.goto(origin + `/chat?id=${gid}`);
      await expect(page.locator('.chat-header')).toContainText(`聊天验收 ${seed}`);
      expect(await (await page.request.get(origin + `/api/goals/${gid}/messages`)).json()).toEqual(before);
      expect((await (await page.request.get(origin + '/api/goals')).json())[0].status).toBe('paused');
      await page.getByLabel('发送给求职助手').fill('解释已有结果，不要重新找岗位。\n' + '合成长消息RustContextBoundary'.repeat(100));
      await page.getByRole('button', { name: '发送 ↑' }).click();
      await expect(page.getByText('已根据本会话仍有效的记录回复。未知信息需要进一步核对。')).toBeVisible({ timeout: 15000 });
      expect(providerPayloads.length).toBe(1);
      expect(JSON.stringify(providerPayloads[0])).toContain(seed);
      const all = await (await page.request.get(origin + `/api/goals/${gid}/messages`)).json();
      expect(all.length).toBe(before.length + 2);
      await page.screenshot({ path: path.join(root!, 'chat-restarted.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByLabel('发送给求职助手')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.join(root!, 'chat-long-narrow.png') });
      await quit(second);
    });
    writeFileSync(path.join(root!, 'chat-evidence.json'), JSON.stringify({ gid, seed, messageCountBeforeRestart: before.length, syntheticProviderRequests: providerPayloads.length, realModelRequests: 0, realBossWrites: 0 }, null, 2));
  } finally { await new Promise<void>(resolve => model.close(() => resolve())); }
});
