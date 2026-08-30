import { execFile } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";

import {
  _electron as electron,
  expect,
  request,
  test,
  type APIRequestContext,
  type APIResponse,
  type ElectronApplication,
  type Page,
} from "@playwright/test";

import { BossFixtureServer } from "./fixture-server";
import { ElectronApplicationOwner } from "./electron-application-owner";

const execFileAsync = promisify(execFile);
const productOrigin = "http://127.0.0.1:8080";
const desktopApplicationCloseTimeoutMs = 60_000;

interface PipelineItem {
  id: string;
  title: string | null;
}

interface ActionItem {
  kind: string;
  status: string;
}

interface DesktopLaunchOptions {
  developerMode?: boolean;
  writesEnabled?: boolean;
}

interface DesktopStateSnapshot {
  phase: string;
  backendReady: boolean;
  desktopConnected: boolean;
  connectorState: string;
  bossWindowState: string;
  emergencyStopped: boolean;
  developerMode: boolean;
  riskConfirmed: boolean;
  errorCode: string | null;
}

interface G4Evidence {
  g4CommandExecutions: 1;
  packagedExecutions: number;
  scenarios: string[];
  formalRoutes: string[];
  formalSettingsButtons: string[];
  trayLabels: string[];
  fixtureFlow: ReturnType<BossFixtureServer["flowSnapshot"]>;
  fixtureWrites: number;
  realBossWrites: 0;
  developerFixtureWriteDelta: number;
  productBossPartitionsSeparated: boolean;
  productRoutePreservedAcrossOpenBoss: boolean;
  recoveryBlockerPreserved: boolean;
  legacyDataCountBefore: number;
  legacyDataCountAfter: number;
  correctKeyFingerprintWritten: boolean;
  wrongKeyFingerprintRemainedNull: boolean;
  bossSessionFiles: number;
}

async function json<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as T;
}

function inheritedEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function scenarioDirectory(root: string, name: string): string {
  const result = path.join(root, `jobpilot-spec003-${name}`);
  mkdirSync(result, { recursive: true });
  return result;
}

function countFiles(root: string): number {
  if (!existsSync(root)) return 0;
  let count = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) count += countFiles(target);
    else if (entry.isFile()) count += 1;
  }
  return count;
}

function writeEvidenceLedgerAtomically(
  userDataRoot: string,
  evidence: G4Evidence,
): void {
  const target = path.join(userDataRoot, "spec003-g4-evidence.json");
  const temporary = `${target}.${String(process.pid)}.tmp`;
  writeFileSync(temporary, JSON.stringify(evidence, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(temporary, target);
}

async function withDesktopApplication<TResult>(
  candidate: string,
  project: string,
  userData: string,
  fixture: BossFixtureServer,
  operation: (
    owner: ElectronApplicationOwner<ElectronApplication>,
  ) => Promise<TResult>,
  options: DesktopLaunchOptions = {},
): Promise<TResult> {
  const application = await electron.launch({
    executablePath: candidate,
    args: options.developerMode ? ["--developer-mode"] : [],
    env: {
      ...inheritedEnvironment(),
      JOBPILOT_DESKTOP_TEST_MODE: "1",
      JOBPILOT_DESKTOP_PROJECT: project,
      JOBPILOT_DESKTOP_TEST_USER_DATA: userData,
      JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN: fixture.origin,
      JOBPILOT_BOSS_WRITES_ENABLED: options.writesEnabled === false ? "0" : "1",
    },
  });
  const owner = new ElectronApplicationOwner(application);
  return owner.run(() => operation(owner));
}

async function state(page: Page): Promise<DesktopStateSnapshot> {
  return page.evaluate(async () => {
    const bridge = (
      window as unknown as {
        jobpilotDesktop: {
          getState(): Promise<DesktopStateSnapshot>;
        };
      }
    ).jobpilotDesktop;
    return bridge.getState();
  });
}

async function waitForReady(page: Page): Promise<void> {
  await page.waitForURL(`${productOrigin}/**`, { timeout: 180_000 });
  await expect
    .poll(() => state(page), { timeout: 30_000 })
    .toMatchObject({
      phase: "ready",
      backendReady: true,
      desktopConnected: true,
    });
}

async function quitThroughBridge(
  owner: ElectronApplicationOwner<ElectronApplication>,
  page: Page,
): Promise<void> {
  await owner.waitForCloseAfter(
    async () => {
      const desktopQuitInitiated = await page.evaluate(() => {
        const bridge = (
          window as unknown as {
            jobpilotDesktop: { quit(): Promise<void> };
          }
        ).jobpilotDesktop;
        window.setTimeout(() => {
          void bridge.quit();
        }, 0);
        return "desktop_quit_initiated";
      });
      expect(desktopQuitInitiated).toBe("desktop_quit_initiated");
    },
    { timeoutMs: desktopApplicationCloseTimeoutMs },
  );
}

async function setupSyntheticAutomation(
  api: APIRequestContext,
): Promise<string> {
  expect(
    (
      await api.put("/api/profile", {
        data: {
          target_roles: [{ name: "后端工程师", source: "user" }],
          skills: [
            { name: "Python", status: "possessed", source: "user" },
            { name: "Docker", status: "possessed", source: "user" },
            { name: "PostgreSQL", status: "possessed", source: "user" },
          ],
          total_years: 5,
          projects: [],
          education: [],
          preferences: {
            locations: {
              value: ["上海"],
              strength: "soft",
              source: "user",
            },
            salary_min: null,
            work_mode: null,
            role_preferences: null,
          },
          field_sources: { skills: "user" },
        },
      })
    ).ok(),
  ).toBe(true);
  const task = await json<{ id: string }>(
    await api.post("/api/automation/search-tasks", {
      data: {
        name: "Spec 003 合成工程岗位",
        keywords: ["工程师"],
        city: "上海",
        salary_min: 20_000,
        salary_max: 30_000,
        experience: "3-5年",
        education: "本科",
        excluded_companies: [],
        enabled: true,
      },
    }),
  );
  for (const template of [
    {
      kind: "outreach",
      name: "Spec 003 首次联系",
      body: "你好，我是{{role}}，熟悉{{skill}}。",
      tone: "专业简洁",
    },
    {
      kind: "low_risk_reply",
      name: "Spec 003 地点回复",
      body: "我的地点偏好是{{location}}。",
      tone: "专业简洁",
    },
    {
      kind: "follow_up",
      name: "Spec 003 单次跟进",
      body: "您好，想礼貌跟进一次。",
      tone: "礼貌简洁",
    },
  ]) {
    expect(
      (
        await api.post("/api/automation/templates", {
          data: {
            ...template,
            forbidden_terms: [],
            approved: true,
            enabled: true,
          },
        })
      ).ok(),
    ).toBe(true);
  }
  expect(
    (
      await api.put("/api/automation/settings", {
        data: {
          risk_acknowledged: true,
          timezone: "Asia/Shanghai",
          window_start: "00:00",
          window_end: "23:59",
          minimum_score: 75,
          minimum_coverage: 0.6,
          daily_evaluation_limit: 50,
          daily_contact_limit: 20,
          daily_provider_request_limit: 200,
          daily_token_limit: 1_000_000,
          daily_cost_limit_usd: 10,
          run_page_limit: 5,
          run_job_limit: 10,
          run_action_limit: 20,
          run_duration_seconds: 1800,
        },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await api.post("/api/automation/settings/connector", {
        data: { enabled: true },
      })
    ).ok(),
  ).toBe(true);
  return task.id;
}

async function createSyntheticRun(
  api: APIRequestContext,
  taskId: string,
): Promise<void> {
  const run = await json<{ status: string }>(
    await api.post("/api/automation/runs", {
      data: { search_task_id: taskId, kind: "immediate" },
    }),
  );
  expect(run.status).toBe("planned");
}

async function invokeTray(
  electronApp: ElectronApplication,
  label: string,
): Promise<boolean> {
  return electronApp.evaluate((_electron, target) => {
    const harness = (
      globalThis as typeof globalThis & {
        __jobpilotDesktopTest?: { invokeTray(value: string): boolean };
      }
    ).__jobpilotDesktopTest;
    return harness?.invokeTray(target) ?? false;
  }, label);
}

async function trayLabels(electronApp: ElectronApplication): Promise<string[]> {
  return electronApp.evaluate(() => {
    const harness = (
      globalThis as typeof globalThis & {
        __jobpilotDesktopTest?: { trayLabels(): string[] };
      }
    ).__jobpilotDesktopTest;
    return harness?.trayLabels() ?? [];
  });
}

function runtimeEnvironment(userData: string): string {
  return path.join(userData, "runtime", ".env");
}

function copyRuntimeEnvironment(source: string, target: string): void {
  mkdirSync(path.dirname(runtimeEnvironment(target)), { recursive: true });
  copyFileSync(runtimeEnvironment(source), runtimeEnvironment(target));
}

async function compose(
  project: string,
  composePath: string,
  userData: string,
  args: string[],
): Promise<string> {
  const result = await execFileAsync(
    "docker",
    [
      "compose",
      "--project-name",
      project,
      "--env-file",
      runtimeEnvironment(userData),
      "-f",
      composePath,
      ...args,
    ],
    { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
  );
  return result.stdout;
}

async function sqlScalar(
  project: string,
  composePath: string,
  userData: string,
  sql: string,
): Promise<string> {
  return (
    await compose(project, composePath, userData, [
      "exec",
      "-T",
      "db",
      "psql",
      "-U",
      "jobpilot",
      "-d",
      "jobpilot",
      "-tA",
      "-c",
      sql,
    ])
  ).trim();
}

async function startDatabase(
  project: string,
  composePath: string,
  userData: string,
): Promise<void> {
  await compose(project, composePath, userData, ["up", "-d", "--wait", "db"]);
}

async function createPortBlocker(): Promise<{
  close(): Promise<void>;
  marker(): Promise<string>;
}> {
  const marker = `synthetic-port-owner-${String(process.pid)}`;
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end(marker);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(8080, "127.0.0.1", resolve);
  });
  return {
    marker: async () => (await fetch(productOrigin)).text(),
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}

test("packaged desktop proves the complete isolated Spec 003 experience", async () => {
  test.setTimeout(720_000);
  const candidate = process.env.JOBPILOT_DESKTOP_CANDIDATE;
  const project = process.env.JOBPILOT_DESKTOP_PROJECT;
  const userDataRoot = process.env.JOBPILOT_DESKTOP_TEST_USER_DATA;
  if (!candidate || !project || !userDataRoot)
    throw new Error("desktop_acceptance_environment_missing");

  const composePath = path.join(
    path.dirname(candidate),
    "resources",
    "runtime",
    "compose.desktop.yaml",
  );
  const fixture = new BossFixtureServer();
  await fixture.start();
  const freshUserData = scenarioDirectory(userDataRoot, "fresh");
  const evidence: G4Evidence = {
    g4CommandExecutions: 1,
    packagedExecutions: 0,
    scenarios: [],
    formalRoutes: [],
    formalSettingsButtons: [],
    trayLabels: [],
    fixtureFlow: fixture.flowSnapshot(),
    fixtureWrites: 0,
    realBossWrites: 0,
    developerFixtureWriteDelta: 0,
    productBossPartitionsSeparated: false,
    productRoutePreservedAcrossOpenBoss: false,
    recoveryBlockerPreserved: false,
    legacyDataCountBefore: 0,
    legacyDataCountAfter: 0,
    correctKeyFingerprintWritten: false,
    wrongKeyFingerprintRemainedNull: false,
    bossSessionFiles: 0,
  };

  try {
    await withDesktopApplication(
      candidate,
      project,
      freshUserData,
      fixture,
      async (electronOwner) => {
        evidence.packagedExecutions += 1;
        const electronApp = electronOwner.application;
        const main = await electronApp.firstWindow();
        await waitForReady(main);
        await expect(
          main.getByRole("region", { name: "首次使用引导" }),
        ).toBeVisible();
        await expect(
          main.getByText("已自动连接", { exact: true }),
        ).toBeVisible();
        expect(await state(main)).toMatchObject({
          phase: "ready",
          desktopConnected: true,
          developerMode: false,
          riskConfirmed: false,
        });
        await main.getByRole("button", { name: "稍后继续" }).click();
        await expect(
          main.getByRole("region", { name: "首次使用引导" }),
        ).toBeHidden();
        evidence.scenarios.push("fresh-cold-start-auto-auth-guide-interrupted");
        await quitThroughBridge(electronOwner, main);
      },
    );

    await withDesktopApplication(
      candidate,
      project,
      freshUserData,
      fixture,
      async (electronOwner) => {
        evidence.packagedExecutions += 1;
        const electronApp = electronOwner.application;
        const api = await request.newContext({ baseURL: productOrigin });
        try {
          const main = await electronApp.firstWindow();
          await waitForReady(main);
          await expect(
            main.getByRole("region", { name: "首次使用引导" }),
          ).toBeVisible();
          await expect(main.getByText("已就绪", { exact: true })).toBeVisible();
          await expect(
            main.getByText("已自动连接", { exact: true }),
          ).toBeVisible();
          evidence.scenarios.push(
            "first-run-guide-restart-restores-real-steps",
          );

          const taskId = await setupSyntheticAutomation(api);
          await createSyntheticRun(api, taskId);
          await expect
            .poll(() => state(main), { timeout: 10_000 })
            .toMatchObject({ riskConfirmed: true });

          const expectedRoutes = [
            ["岗位", "/"],
            ["我的画像", "/profile"],
            ["Pipeline", "/automation/pipeline"],
            ["沟通", "/automation/conversations"],
            ["日历", "/automation/calendar"],
            ["通知", "/automation/notifications"],
            ["统计", "/automation/stats"],
            ["自动化设置", "/automation/settings"],
          ] as const;
          const formalNavigation = main.locator('nav[aria-label="主导航"]');
          await expect(formalNavigation.getByRole("link")).toHaveCount(
            expectedRoutes.length,
          );
          const forbidden = [
            "打开 JobPilot Web",
            "使用浏览器打开",
            "创建配对码",
            "只读同步当前页",
            "检查当前 BOSS 页面结构",
            "配对 Companion",
            "测试报告路径",
          ];
          for (const [label, route] of expectedRoutes) {
            const navigationLink = formalNavigation.getByRole("link", {
              name: label,
              exact: true,
            });
            await expect(navigationLink).toHaveCount(1);
            await navigationLink.click();
            await main.waitForURL(`${productOrigin}${route}`);
            const surface = await main.locator("body").innerText();
            for (const text of forbidden) expect(surface).not.toContain(text);
            evidence.formalRoutes.push(route);
          }
          const formalBridgeKeys = await main.evaluate(() =>
            Object.keys(
              (
                window as unknown as {
                  jobpilotDesktop: Record<string, unknown>;
                }
              ).jobpilotDesktop,
            ).sort(),
          );
          expect(formalBridgeKeys).toEqual(
            [
              "clearBossSession",
              "developerMode",
              "emergencyStop",
              "getAutostart",
              "getState",
              "importLegacyConfig",
              "openBoss",
              "quit",
              "retryCore",
              "setAutostart",
              "subscribeState",
              "takeOverBoss",
            ].sort(),
          );
          if (
            await main
              .getByRole("button", { name: "稍后继续" })
              .isVisible()
              .catch(() => false)
          ) {
            await main.getByRole("button", { name: "稍后继续" }).click();
          }
          await expect(
            main.getByRole("heading", { name: "受控求职自动化" }),
          ).toBeVisible();
          const taskName = main.getByRole("textbox", {
            name: "任务名称",
            exact: true,
          });
          await expect(taskName).toHaveCount(1);
          await expect(taskName).toHaveValue("Spec 003 合成工程岗位");
          const expectedSettingsButtons = [
            "打开/返回 BOSS 工作区",
            "紧急停止",
            "停用 Connector",
            "保存策略",
            "创建并启用",
            "立即运行",
            "保存编辑",
            "删除任务",
            "批准并启用",
            "由我接管 BOSS",
            "退出并清除 BOSS Session",
          ].sort();
          await expect(main.locator("button.el-button:visible")).toHaveCount(
            expectedSettingsButtons.length,
          );
          const bossWorkspaceEntry = main.getByRole("button", {
            name: "打开/返回 BOSS 工作区",
            exact: true,
          });
          await expect(bossWorkspaceEntry).toHaveCount(1);
          await expect(
            main
              .locator('section[aria-label="桌面运行状态"]')
              .getByRole("button", {
                name: "打开/返回 BOSS 工作区",
                exact: true,
              }),
          ).toHaveCount(1);
          await expect(
            main.locator("main.main").getByRole("button", {
              name: "打开/返回 BOSS 工作区",
              exact: true,
            }),
          ).toHaveCount(0);
          for (const label of expectedSettingsButtons) {
            await expect(
              main.getByRole("button", { name: label, exact: true }),
            ).toHaveCount(1);
          }
          evidence.formalSettingsButtons = expectedSettingsButtons;
          evidence.scenarios.push("formal-navigation-settings-button-audit");

          const routeBeforeBoss = main.url();
          const sentinel = await main.evaluate(() => {
            const value = `sentinel-${String(Date.now())}`;
            (
              window as unknown as { __jobpilotNavigationSentinel?: string }
            ).__jobpilotNavigationSentinel = value;
            return value;
          });
          await main.evaluate(async () => {
            await (
              window as unknown as {
                jobpilotDesktop: { openBoss(): Promise<void> };
              }
            ).jobpilotDesktop.openBoss();
          });
          await expect
            .poll(
              () =>
                electronApp
                  .windows()
                  .filter((window) => window.url().startsWith(fixture.origin))
                  .length,
            )
            .toBe(1);
          await main.waitForTimeout(2_000);
          expect(main.url()).toBe(routeBeforeBoss);
          expect(
            await main.evaluate(
              () =>
                (
                  window as unknown as {
                    __jobpilotNavigationSentinel?: string;
                  }
                ).__jobpilotNavigationSentinel,
            ),
          ).toBe(sentinel);
          evidence.productRoutePreservedAcrossOpenBoss = true;

          const boss = electronApp
            .windows()
            .find((window) => window.url().startsWith(fixture.origin));
          if (!boss) throw new Error("desktop_boss_window_missing");
          const boundaries = await electronApp.evaluate(
            ({ BrowserWindow, session }, origins) => {
              const windows = BrowserWindow.getAllWindows();
              const product = windows.find((window) =>
                window.webContents.getURL().startsWith(origins.product),
              );
              const bossWindow = windows.find((window) =>
                window.webContents.getURL().startsWith(origins.fixture),
              );
              if (!product || !bossWindow) return null;
              const productContents = product.webContents;
              const bossContents = bossWindow.webContents;
              const expectedBossSession = session.fromPartition(
                "persist:jobpilot-boss",
              );
              const productStoragePath =
                productContents.session.getStoragePath();
              const bossStoragePath = bossContents.session.getStoragePath();
              const expectedBossStoragePath =
                expectedBossSession.getStoragePath();
              return {
                productId: productContents.id,
                bossId: bossContents.id,
                productUsesDefaultSession:
                  productContents.session === session.defaultSession,
                bossUsesExpectedPersistentSession:
                  bossContents.session === expectedBossSession,
                sessionsSeparated:
                  productContents.session !== bossContents.session,
                productSessionIsPersistent:
                  productContents.session.isPersistent(),
                bossSessionIsPersistent: bossContents.session.isPersistent(),
                productStoragePathObserved:
                  typeof productStoragePath === "string" &&
                  productStoragePath.length > 0,
                bossStoragePathObserved:
                  typeof bossStoragePath === "string" &&
                  bossStoragePath.length > 0,
                bossStoragePathMatchesExpected:
                  bossStoragePath !== null &&
                  bossStoragePath === expectedBossStoragePath,
                storagePathsSeparated:
                  productStoragePath !== null &&
                  bossStoragePath !== null &&
                  productStoragePath !== bossStoragePath,
              };
            },
            { product: productOrigin, fixture: fixture.origin },
          );
          expect(boundaries).not.toBeNull();
          if (!boundaries) throw new Error("desktop_window_boundaries_missing");
          expect(boundaries.productId).not.toBe(boundaries.bossId);
          expect(boundaries.productUsesDefaultSession).toBe(true);
          expect(boundaries.bossUsesExpectedPersistentSession).toBe(true);
          expect(boundaries.sessionsSeparated).toBe(true);
          expect(boundaries.productSessionIsPersistent).toBe(true);
          expect(boundaries.bossSessionIsPersistent).toBe(true);
          expect(boundaries.productStoragePathObserved).toBe(true);
          expect(boundaries.bossStoragePathObserved).toBe(true);
          expect(boundaries.bossStoragePathMatchesExpected).toBe(true);
          expect(boundaries.storagePathsSeparated).toBe(true);
          const authenticatedProductBridgeState = await state(main);
          expect(authenticatedProductBridgeState).toMatchObject({
            phase: "ready",
            backendReady: true,
            desktopConnected: true,
          });
          const productRendererGlobals = await main.evaluate(() => ({
            bridge: typeof (window as unknown as { jobpilotDesktop?: unknown })
              .jobpilotDesktop,
            nodeProcess: typeof (globalThis as { process?: unknown }).process,
            nodeRequire: typeof (globalThis as { require?: unknown }).require,
          }));
          expect(productRendererGlobals).toEqual({
            bridge: "object",
            nodeProcess: "undefined",
            nodeRequire: "undefined",
          });
          const bossRendererGlobals = await boss.evaluate(() => ({
            desktopBridge: typeof (
              window as unknown as { jobpilotDesktop?: unknown }
            ).jobpilotDesktop,
            legacyBridge: typeof (window as unknown as { jobpilot?: unknown })
              .jobpilot,
            nodeProcess: typeof (globalThis as { process?: unknown }).process,
            nodeRequire: typeof (globalThis as { require?: unknown }).require,
          }));
          expect(bossRendererGlobals).toEqual({
            desktopBridge: "undefined",
            legacyBridge: "undefined",
            nodeProcess: "undefined",
            nodeRequire: "undefined",
          });
          const productUrlBeforeBoundaryProbe = main.url();
          await main.evaluate((target) => {
            window.location.href = target;
          }, fixture.origin);
          await main.waitForTimeout(300);
          expect(main.url()).toBe(productUrlBeforeBoundaryProbe);
          const bossUrlBeforeBoundaryProbe = boss.url();
          await boss.evaluate((target) => {
            window.location.href = target;
          }, productOrigin);
          await boss.waitForTimeout(300);
          expect(boss.url()).toBe(bossUrlBeforeBoundaryProbe);
          evidence.productBossPartitionsSeparated = true;

          await expect
            .poll(
              async () =>
                (
                  await json<PipelineItem[]>(
                    await api.get("/api/automation/pipeline"),
                  )
                ).length,
              { timeout: 30_000 },
            )
            .toBe(2);
          const discovered = await json<PipelineItem[]>(
            await api.get("/api/automation/pipeline"),
          );
          const primary = discovered.find(
            (item) => item.title === "后端工程师",
          );
          const followup = discovered.find(
            (item) => item.title === "平台工程师",
          );
          if (!primary || !followup)
            throw new Error("fixture_positions_missing");
          fixture.setPosition("primary", primary.id);
          fixture.setPosition("followup", followup.id);
          await expect
            .poll(
              async () =>
                (
                  await json<ActionItem[]>(
                    await api.get("/api/automation/actions"),
                  )
                ).filter(
                  (item) =>
                    item.kind === "send_outreach" &&
                    item.status === "succeeded",
                ).length,
              { timeout: 60_000 },
            )
            .toBe(2);
          const flow = fixture.flowSnapshot();
          expect(flow.searchLoads).toBeGreaterThan(0);
          expect(flow.detailLoads).toBeGreaterThan(0);
          expect(flow.contactOpens).toBeGreaterThan(0);
          expect(flow.conversationLoads).toBeGreaterThan(0);
          expect(fixture.sendAttempts().length).toBeGreaterThan(0);
          evidence.fixtureFlow = flow;
          evidence.fixtureWrites = fixture.sendAttempts().length;
          evidence.scenarios.push(
            "synthetic-search-detail-contact-without-manual-sync",
          );

          await boss.evaluate(() => {
            localStorage.setItem("jobpilot-synthetic-session", "preserved");
            document.cookie =
              "jobpilot_synthetic_session=preserved; expires=Fri, 31 Dec 2038 23:59:59 GMT; path=/; SameSite=Lax";
          });
          const bossId = boundaries.bossId;
          await electronApp.evaluate(({ BrowserWindow }, fixtureOrigin) => {
            BrowserWindow.getAllWindows()
              .find((window) =>
                window.webContents.getURL().startsWith(fixtureOrigin),
              )
              ?.close();
          }, fixture.origin);
          await expect
            .poll(() =>
              electronApp.evaluate(({ BrowserWindow }, fixtureOrigin) => {
                const target = BrowserWindow.getAllWindows().find((window) =>
                  window.webContents.getURL().startsWith(fixtureOrigin),
                );
                return target
                  ? { id: target.webContents.id, visible: target.isVisible() }
                  : null;
              }, fixture.origin),
            )
            .toEqual({ id: bossId, visible: false });
          await main.evaluate(async () => {
            await (
              window as unknown as {
                jobpilotDesktop: { openBoss(): Promise<void> };
              }
            ).jobpilotDesktop.openBoss();
          });
          expect(
            await electronApp.evaluate(
              ({ BrowserWindow }, fixtureOrigin) =>
                BrowserWindow.getAllWindows().find((window) =>
                  window.webContents.getURL().startsWith(fixtureOrigin),
                )?.webContents.id,
              fixture.origin,
            ),
          ).toBe(bossId);

          await main.evaluate(async () => {
            await (
              window as unknown as {
                jobpilotDesktop: { emergencyStop(): Promise<void> };
              }
            ).jobpilotDesktop.emergencyStop();
          });
          await expect
            .poll(() => state(main))
            .toMatchObject({
              emergencyStopped: true,
            });
          expect(main.url()).toBe(routeBeforeBoss);
          expect(
            await main.evaluate(
              () =>
                (
                  window as unknown as {
                    __jobpilotNavigationSentinel?: string;
                  }
                ).__jobpilotNavigationSentinel,
            ),
          ).toBe(sentinel);
          expect(
            (
              await api.post("/api/automation/settings/connector", {
                data: { enabled: true },
              })
            ).ok(),
          ).toBe(true);
          await main.evaluate(async () => {
            await (
              window as unknown as {
                jobpilotDesktop: { openBoss(): Promise<void> };
              }
            ).jobpilotDesktop.openBoss();
          });
          expect(main.url()).toBe(routeBeforeBoss);
          evidence.scenarios.push(
            "ready-boss-emergency-stop-recovery-no-navigation",
          );

          await electronApp.evaluate(({ BrowserWindow }, origin) => {
            BrowserWindow.getAllWindows()
              .find((window) => window.webContents.getURL().startsWith(origin))
              ?.close();
          }, productOrigin);
          await expect
            .poll(() =>
              electronApp.evaluate(({ BrowserWindow }, origin) => {
                const product = BrowserWindow.getAllWindows().find((window) =>
                  window.webContents.getURL().startsWith(origin),
                );
                return Boolean(product && !product.isVisible());
              }, productOrigin),
            )
            .toBe(true);
          evidence.trayLabels = await trayLabels(electronApp);
          expect(evidence.trayLabels).toEqual([
            "打开 JobPilot",
            "打开/返回 BOSS 工作区",
            "紧急停止",
            "退出 JobPilot",
          ]);
          expect(await invokeTray(electronApp, "打开 JobPilot")).toBe(true);
          await expect
            .poll(() =>
              electronApp.evaluate(
                ({ BrowserWindow }, origin) =>
                  Boolean(
                    BrowserWindow.getAllWindows()
                      .find((window) =>
                        window.webContents.getURL().startsWith(origin),
                      )
                      ?.isVisible(),
                  ),
                productOrigin,
              ),
            )
            .toBe(true);
          evidence.scenarios.push("main-close-tray-enumeration-and-restore");
          await electronOwner.waitForCloseAfter(
            async () => {
              expect(await invokeTray(electronApp, "退出 JobPilot")).toBe(true);
            },
            { timeoutMs: desktopApplicationCloseTimeoutMs },
          );
        } finally {
          await api.dispose();
        }
      },
    );

    expect(
      (
        await compose(project, composePath, freshUserData, [
          "ps",
          "--status",
          "running",
          "-q",
        ])
      ).trim(),
    ).toBe("");
    await execFileAsync("docker", [
      "volume",
      "inspect",
      `${project}_postgres_data`,
    ]);
    evidence.bossSessionFiles = countFiles(
      path.join(freshUserData, "Partitions", "jobpilot-boss"),
    );
    expect(evidence.bossSessionFiles).toBeGreaterThan(0);

    const writesBeforeDeveloper = fixture.sendAttempts().length;
    await withDesktopApplication(
      candidate,
      project,
      freshUserData,
      fixture,
      async (electronOwner) => {
        evidence.packagedExecutions += 1;
        const electronApp = electronOwner.application;
        const main = await electronApp.firstWindow();
        await waitForReady(main);
        expect(await state(main)).toMatchObject({ developerMode: true });
        await expect(
          main.getByRole("link", { name: "开发者模式", exact: true }),
        ).toBeVisible();
        await main
          .getByRole("link", { name: "开发者模式", exact: true })
          .click();
        await expect(
          main.getByText("Connector 只读诊断", { exact: true }),
        ).toBeVisible();
        const developerBridgeKeys = await main.evaluate(() =>
          Object.keys(
            (
              window as unknown as {
                jobpilotDesktop: Record<string, unknown>;
              }
            ).jobpilotDesktop,
          ),
        );
        expect(developerBridgeKeys).toEqual(
          expect.arrayContaining([
            "openReadOnlyDiagnostics",
            "inspectBossReadOnly",
            "syncBossReadOnly",
          ]),
        );
        await main.evaluate(async () => {
          const bridge = (
            window as unknown as {
              jobpilotDesktop: {
                openReadOnlyDiagnostics(): Promise<void>;
                inspectBossReadOnly(): Promise<{ pageHint: string }>;
              };
            }
          ).jobpilotDesktop;
          await bridge.openReadOnlyDiagnostics();
          const diagnostic = await bridge.inspectBossReadOnly();
          if (diagnostic.pageHint !== "search")
            throw new Error("developer_diagnostic_page_unexpected");
        });
        const boss = electronApp
          .windows()
          .find((window) => window.url().startsWith(fixture.origin));
        if (!boss) throw new Error("developer_boss_window_missing");
        expect(
          await boss.evaluate(() => ({
            storage: localStorage.getItem("jobpilot-synthetic-session"),
            cookie: document.cookie,
          })),
        ).toMatchObject({ storage: "preserved" });
        expect(await boss.evaluate(() => document.cookie)).toContain(
          "jobpilot_synthetic_session=preserved",
        );
        evidence.developerFixtureWriteDelta =
          fixture.sendAttempts().length - writesBeforeDeveloper;
        expect(evidence.developerFixtureWriteDelta).toBe(0);
        evidence.scenarios.push(
          "developer-readonly-session-preserved-no-write-expansion",
        );
        await quitThroughBridge(electronOwner, main);
      },
      { developerMode: true, writesEnabled: false },
    );

    await withDesktopApplication(
      candidate,
      project,
      freshUserData,
      fixture,
      async (electronOwner) => {
        evidence.packagedExecutions += 1;
        const electronApp = electronOwner.application;
        const main = await electronApp.firstWindow();
        await waitForReady(main);
        expect(await state(main)).toMatchObject({ developerMode: false });
        await expect(
          main.getByRole("link", { name: "开发者模式", exact: true }),
        ).toHaveCount(0);
        expect(
          await main.evaluate(
            () =>
              typeof (
                window as unknown as {
                  jobpilotDesktop: { openReadOnlyDiagnostics?: unknown };
                }
              ).jobpilotDesktop.openReadOnlyDiagnostics,
          ),
        ).toBe("undefined");
        await main.goto(`${productOrigin}/developer/connector`);
        await expect(main.getByText("Connector 只读诊断")).toHaveCount(0);
        evidence.scenarios.push(
          "developer-mode-does-not-persist-across-restart",
        );
        await quitThroughBridge(electronOwner, main);
      },
      { writesEnabled: false },
    );

    const blocker = await createPortBlocker();
    try {
      const blockerMarker = await blocker.marker();
      await withDesktopApplication(
        candidate,
        project,
        freshUserData,
        fixture,
        async (electronOwner) => {
          evidence.packagedExecutions += 1;
          const electronApp = electronOwner.application;
          const main = await electronApp.firstWindow();
          await expect
            .poll(() => state(main), { timeout: 30_000 })
            .toMatchObject({
              phase: "recoverable_error",
              errorCode: "port_in_use",
              backendReady: false,
              desktopConnected: false,
            });
          expect(await blocker.marker()).toBe(blockerMarker);
          evidence.recoveryBlockerPreserved = true;
          await blocker.close();
          await main.evaluate(() => {
            void (
              window as unknown as {
                jobpilotDesktop: { retryCore(): Promise<void> };
              }
            ).jobpilotDesktop.retryCore();
          });
          await waitForReady(main);
          evidence.scenarios.push(
            "real-port-conflict-recovers-without-owner-modification",
          );
          await quitThroughBridge(electronOwner, main);
        },
        { writesEnabled: false },
      );
    } finally {
      await blocker.close();
    }

    const upgradeGood = scenarioDirectory(userDataRoot, "upgrade-good");
    copyRuntimeEnvironment(freshUserData, upgradeGood);
    await startDatabase(project, composePath, upgradeGood);
    await sqlScalar(
      project,
      composePath,
      upgradeGood,
      "UPDATE automation_settings SET encryption_key_fingerprint = NULL; SELECT 'ok';",
    );
    evidence.legacyDataCountBefore = Number(
      await sqlScalar(
        project,
        composePath,
        upgradeGood,
        "SELECT count(*) FROM positions;",
      ),
    );
    expect(evidence.legacyDataCountBefore).toBeGreaterThan(0);
    expect(
      await sqlScalar(
        project,
        composePath,
        upgradeGood,
        "SELECT COALESCE(encryption_key_fingerprint, 'NULL') FROM automation_settings LIMIT 1;",
      ),
    ).toBe("NULL");

    await withDesktopApplication(
      candidate,
      project,
      upgradeGood,
      fixture,
      async (electronOwner) => {
        evidence.packagedExecutions += 1;
        const electronApp = electronOwner.application;
        const main = await electronApp.firstWindow();
        await waitForReady(main);
        const upgradeApi = await request.newContext({ baseURL: productOrigin });
        try {
          evidence.legacyDataCountAfter = (
            await json<PipelineItem[]>(
              await upgradeApi.get("/api/automation/pipeline"),
            )
          ).length;
        } finally {
          await upgradeApi.dispose();
        }
        expect(evidence.legacyDataCountAfter).toBe(
          evidence.legacyDataCountBefore,
        );
        evidence.correctKeyFingerprintWritten = /^[0-9a-f]{64}$/u.test(
          await sqlScalar(
            project,
            composePath,
            upgradeGood,
            "SELECT COALESCE(encryption_key_fingerprint, 'NULL') FROM automation_settings LIMIT 1;",
          ),
        );
        expect(evidence.correctKeyFingerprintWritten).toBe(true);
        evidence.scenarios.push(
          "synthetic-spec002-correct-key-upgrade-preserves-data",
        );
        await quitThroughBridge(electronOwner, main);
      },
      { writesEnabled: false },
    );

    await startDatabase(project, composePath, upgradeGood);
    await sqlScalar(
      project,
      composePath,
      upgradeGood,
      "UPDATE automation_settings SET encryption_key_fingerprint = NULL; SELECT 'ok';",
    );
    const upgradeBad = scenarioDirectory(userDataRoot, "upgrade-bad");
    copyRuntimeEnvironment(freshUserData, upgradeBad);
    const badEnvironmentPath = runtimeEnvironment(upgradeBad);
    const badMasterKey = Buffer.alloc(32, 93).toString("base64");
    const badEnvironment = readFileSync(badEnvironmentPath, "utf8").replace(
      /^AUTOMATION_MASTER_KEY=.*$/mu,
      `AUTOMATION_MASTER_KEY=${badMasterKey}`,
    );
    writeFileSync(badEnvironmentPath, badEnvironment, {
      encoding: "utf8",
      mode: 0o600,
    });

    await withDesktopApplication(
      candidate,
      project,
      upgradeBad,
      fixture,
      async (electronOwner) => {
        evidence.packagedExecutions += 1;
        const electronApp = electronOwner.application;
        const main = await electronApp.firstWindow();
        await expect
          .poll(() => state(main), { timeout: 150_000 })
          .toMatchObject({
            phase: "recoverable_error",
            backendReady: false,
            desktopConnected: false,
          });
        evidence.wrongKeyFingerprintRemainedNull =
          (await sqlScalar(
            project,
            composePath,
            upgradeGood,
            "SELECT COALESCE(encryption_key_fingerprint, 'NULL') FROM automation_settings LIMIT 1;",
          )) === "NULL";
        expect(evidence.wrongKeyFingerprintRemainedNull).toBe(true);
        expect(
          Number(
            await sqlScalar(
              project,
              composePath,
              upgradeGood,
              "SELECT count(*) FROM positions;",
            ),
          ),
        ).toBe(evidence.legacyDataCountBefore);
        evidence.scenarios.push(
          "synthetic-spec002-wrong-key-fails-closed-zero-fingerprint-write",
        );
        await quitThroughBridge(electronOwner, main);
      },
      { writesEnabled: false },
    );

    expect(evidence.productRoutePreservedAcrossOpenBoss).toBe(true);
    expect(evidence.productBossPartitionsSeparated).toBe(true);
    expect(evidence.recoveryBlockerPreserved).toBe(true);
    expect(evidence.realBossWrites).toBe(0);
    expect(evidence.fixtureWrites).toBeGreaterThan(0);
    expect(evidence.packagedExecutions).toBe(7);
    expect(evidence.scenarios).toHaveLength(11);
    writeEvidenceLedgerAtomically(userDataRoot, evidence);
  } finally {
    await fixture.close();
  }
});
