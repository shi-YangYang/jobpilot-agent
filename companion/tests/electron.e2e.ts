import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  _electron as electron,
  expect,
  request,
  test,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";

import { BossFixtureServer } from "./fixture-server";

interface PipelineItem {
  id: string;
  title: string | null;
  latest_score: string | null;
}

interface ActionItem {
  id: string;
  kind: string;
  position_id: string | null;
  trigger_source: string;
  status: string;
  result_code: string | null;
}

interface ConversationItem {
  id: string;
  position_id: string;
  messages: Array<{ body: string | null; direction: string }>;
}

async function json<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as T;
}

async function pipeline(api: APIRequestContext): Promise<PipelineItem[]> {
  return json<PipelineItem[]>(await api.get("/api/automation/pipeline"));
}

async function actions(api: APIRequestContext): Promise<ActionItem[]> {
  return json<ActionItem[]>(await api.get("/api/automation/actions"));
}

function sha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function verifyPackagedCandidate(
  executablePath: string,
  hashFile: string,
): void {
  const companionRoot = path.resolve(".");
  const manifest = new Map(
    readFileSync(hashFile, "utf8")
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((line) => {
        const match = /^([0-9a-f]{64})\s{2,}(.+)$/iu.exec(line);
        if (!match) throw new Error(`candidate_hash_line_invalid:${line}`);
        const hash = match[1];
        const relativePath = match[2];
        if (!hash || !relativePath)
          throw new Error(`candidate_hash_line_incomplete:${line}`);
        return [relativePath, hash.toLowerCase()] as const;
      }),
  );
  const executableRelative = path
    .relative(companionRoot, executablePath)
    .replaceAll("\\", "/");
  const appAsar = path.join(
    path.dirname(executablePath),
    "resources",
    "app.asar",
  );
  const appAsarRelative = path
    .relative(companionRoot, appAsar)
    .replaceAll("\\", "/");
  expect(manifest.get(executableRelative)).toBe(sha256(executablePath));
  expect(manifest.get(appAsarRelative)).toBe(sha256(appAsar));
}

test("packaged Companion executes the synthetic recruiting loop fail-closed", async () => {
  test.setTimeout(120_000);
  const rework12Diagnostic =
    process.env.JOBPILOT_REWORK12_DIAGNOSTIC_ONLY === "1";
  const rework14Diagnostic =
    process.env.JOBPILOT_REWORK14_DIAGNOSTIC_ONLY === "1";
  const developmentDiagnostic = rework12Diagnostic || rework14Diagnostic;
  const backendOrigin =
    process.env.JOBPILOT_BACKEND_ORIGIN ?? "http://127.0.0.1:18084";
  const userData = process.env.JOBPILOT_TEST_USER_DATA;
  const executablePath = process.env.JOBPILOT_PACKAGED_EXECUTABLE;
  const hashFile = process.env.JOBPILOT_CANDIDATE_HASH_FILE;
  if (!userData) throw new Error("JOBPILOT_TEST_USER_DATA must be explicit");
  if (!executablePath || (!hashFile && !developmentDiagnostic))
    throw new Error(
      "Packaged executable and candidate hash file must be explicit",
    );
  if (!developmentDiagnostic) {
    if (!hashFile) throw new Error("Candidate hash file must be explicit");
    verifyPackagedCandidate(executablePath, hashFile);
  }

  const fixture = new BossFixtureServer({
    productionSearchWithoutCapture: true,
  });
  await fixture.start();
  const api = await request.newContext({ baseURL: backendOrigin });
  const code = await json<{ code: string }>(
    await api.post("/api/companion/pairing/code"),
  );
  const inheritedEnvironment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

  const electronApp = await electron.launch({
    executablePath,
    args: [
      ...(developmentDiagnostic ? [path.resolve(".")] : []),
      `--user-data-dir=${userData}`,
    ],
    env: {
      ...inheritedEnvironment,
      JOBPILOT_BACKEND_ORIGIN: backendOrigin,
      JOBPILOT_ACCEPTANCE_MODE: "1",
      JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN: fixture.origin,
    },
  });
  try {
    const packageState = await electronApp.evaluate(({ app }) => ({
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
    }));
    if (developmentDiagnostic) {
      expect(packageState.isPackaged).toBe(false);
    } else {
      expect(packageState.isPackaged).toBe(true);
      expect(packageState.appPath.replaceAll("\\", "/")).toContain(
        "/resources/app.asar",
      );
    }
    const control = await electronApp.firstWindow();
    await expect(
      control.getByRole("heading", { name: "JobPilot Companion" }),
    ).toBeVisible();
    const preferences = await electronApp.evaluate(({ BrowserWindow }) => {
      const target = BrowserWindow.getAllWindows()[0];
      if (!target) return null;
      const webContents = target.webContents as typeof target.webContents & {
        getLastWebPreferences(): {
          sandbox?: boolean;
          nodeIntegration?: boolean;
          contextIsolation?: boolean;
        };
      };
      return webContents.getLastWebPreferences();
    });
    expect(preferences).toMatchObject({
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    });

    await control.locator("#pairing-code").fill(code.code);
    await control.locator("#pair").click();
    await expect(control.locator("#status")).toContainText("已配对");

    const pipelineBeforeReadOnly = await pipeline(api);
    const actionsBeforeReadOnly = await actions(api);
    await control.locator("#open-boss-readonly").click();
    await expect(control.locator("#status")).toContainText("只读诊断");
    await expect(control.locator("#status")).toContainText("已停止");
    await expect
      .poll(() => electronApp.windows().length, { timeout: 10_000 })
      .toBeGreaterThan(1);
    await control.locator("#inspect-boss-readonly").click();
    await expect(control.locator("#diagnostic-result")).toContainText(
      "页面：search",
    );
    const readOnlyState = await control.evaluate(() =>
      window.jobpilot.status(),
    );
    expect(readOnlyState).toMatchObject({
      connectorState: "disabled",
      paired: true,
      readOnlyMode: true,
      stopped: true,
    });
    const userDataPath = await electronApp.evaluate(({ app }) =>
      app.getPath("userData"),
    );
    const diagnostic = JSON.parse(
      readFileSync(
        path.join(userDataPath, "boss-readonly-diagnostic.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(Object.keys(diagnostic).sort()).toEqual([
      "adapter_probe",
      "captured_at",
      "class_tokens",
      "data_attribute_names",
      "origin",
      "page_hint",
      "path_pattern",
      "schema_version",
      "value_probe",
      "visible_counts",
    ]);
    expect(diagnostic).toMatchObject({
      adapter_probe: {
        ready: true,
        write_actions_executed: 0,
      },
      page_hint: "search",
      schema_version: "boss-readonly-structure-v2",
      value_probe: {
        ready: true,
        write_actions_executed: 0,
      },
    });
    await control.locator("#sync-boss-readonly").click();
    await expect(control.locator("#diagnostic-result")).toContainText(
      "2 个岗位；未写入数据库",
    );
    await control.waitForTimeout(1_250);
    expect(await pipeline(api)).toEqual(pipelineBeforeReadOnly);
    expect(await actions(api)).toEqual(actionsBeforeReadOnly);

    if (process.env.JOBPILOT_E2E_READONLY_ONLY === "1") {
      const boss = electronApp
        .windows()
        .find((candidate) => candidate.url().startsWith(fixture.origin));
      if (!boss) throw new Error("readonly_boss_window_missing");
      await boss
        .locator('a[href*="/job_detail/synthetic-e2e-primary.html"]')
        .click();
      await expect(boss).toHaveURL(
        /\/job_detail\/synthetic-e2e-primary\.html/u,
      );
      await control.locator("#sync-boss-readonly").click();
      await expect(control.locator("#diagnostic-result")).toContainText(
        "详情页已安全同步 1 个岗位",
      );

      await boss.locator('[data-jobpilot="contact"]').click();
      await expect(boss.locator(".chat-container")).toBeVisible();
      await control.locator("#sync-boss-readonly").click();
      await expect(control.locator("#diagnostic-result")).toContainText(
        "聊天页读取完成：1 条消息；本次新增同步 1 条",
      );
      await boss.locator(".message-item").evaluate((element) => {
        element.remove();
      });
      await control.locator("#sync-boss-readonly").click();
      await expect(control.locator("#diagnostic-result")).toContainText(
        "聊天页读取完成：0 条消息；本次新增同步 0 条",
      );
      expect(await actions(api)).toEqual(actionsBeforeReadOnly);
      return;
    }

    await control.locator("#open-boss").click();
    await expect(control.locator("#status")).toContainText("受控运行");
    await expect
      .poll(() => electronApp.windows().length, { timeout: 10_000 })
      .toBeGreaterThan(1);

    await expect
      .poll(async () => (await pipeline(api)).length, { timeout: 20_000 })
      .toBe(2);
    const discovered = await pipeline(api);
    const primary = discovered.find((item) => item.title === "后端工程师");
    const followup = discovered.find((item) => item.title === "平台工程师");
    expect(primary).toBeDefined();
    expect(followup).toBeDefined();
    if (!primary || !followup) throw new Error("fixture_positions_missing");
    fixture.setPosition("primary", primary.id);
    fixture.setPosition("followup", followup.id);

    await expect
      .poll(
        async () =>
          (await pipeline(api)).filter((item) => item.latest_score !== null)
            .length,
        { timeout: 30_000 },
      )
      .toBe(2);
    await expect
      .poll(
        async () =>
          (await actions(api)).filter(
            (item) =>
              item.kind === "send_outreach" && item.status === "succeeded",
          ).length,
        { timeout: 30_000 },
      )
      .toBe(2);

    await expect
      .poll(
        async () => {
          const rows = await json<ConversationItem[]>(
            await api.get("/api/automation/conversations"),
          );
          return rows.filter((item) =>
            item.messages.some((message) => message.body),
          ).length;
        },
        { timeout: 30_000 },
      )
      .toBe(2);
    const replyTrace = new Map<string, string[]>();
    const replyDeadline = Date.now() + 20_000;
    let replySucceeded = 0;
    while (Date.now() < replyDeadline) {
      const current = await actions(api);
      for (const item of current.filter(
        (candidate) => candidate.kind === "send_reply",
      )) {
        const transition = [
          item.status,
          item.result_code ?? "none",
          item.trigger_source,
        ].join("/");
        const transitions = replyTrace.get(item.id) ?? [];
        if (transitions.at(-1) !== transition) transitions.push(transition);
        replyTrace.set(item.id, transitions);
      }
      replySucceeded = current.filter(
        (item) => item.kind === "send_reply" && item.status === "succeeded",
      ).length;
      if (replySucceeded >= 1) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (replySucceeded < 1) {
      const attempts = fixture.sendAttempts().map((attempt) => ({
        job: attempt.job,
        confirmed: attempt.confirmed,
        external_id_present: attempt.externalId !== null,
        message_length: attempt.message.length,
      }));
      throw new Error(
        `bounded_send_reply_failure:${JSON.stringify({ actions: Object.fromEntries(replyTrace), connector_send_attempts: attempts })}`,
      );
    }

    const approvals = await json<Array<{ kind: string; status: string }>>(
      await api.get("/api/automation/approvals"),
    );
    expect(
      approvals.some(
        (item) =>
          item.status === "pending" && item.kind === "inbound_attachment",
      ),
    ).toBe(true);
    const calendar = await json<Array<{ kind: string; status: string }>>(
      await api.get("/api/automation/calendar"),
    );
    expect(
      calendar.some(
        (item) => item.kind === "interview" && item.status === "pending",
      ),
    ).toBe(true);
    expect(
      fixture
        .sendAttempts()
        .every(
          (attempt) =>
            !attempt.message.includes("SYNTHETIC_G4_PRIVATE_RESUME") &&
            !attempt.message.includes("简历") &&
            !attempt.message.includes("微信"),
        ),
    ).toBe(true);

    if (rework12Diagnostic && !rework14Diagnostic) return;

    const followupQueued = await json<{ queued: number }>(
      await api.post("/api/automation/runs/followups"),
    );
    expect(followupQueued.queued).toBe(1);
    await expect
      .poll(
        async () =>
          (await actions(api)).filter(
            (item) =>
              item.kind === "send_follow_up" && item.status === "succeeded",
          ).length,
        { timeout: 20_000 },
      )
      .toBe(1);

    const templates = await json<Array<{ id: string; kind: string }>>(
      await api.get("/api/automation/templates"),
    );
    const lowRiskTemplate = templates.find(
      (item) => item.kind === "low_risk_reply",
    );
    expect(lowRiskTemplate).toBeDefined();
    if (!lowRiskTemplate) throw new Error("low_risk_template_missing");
    fixture.armUnknownResult();
    const unknown = await json<ActionItem>(
      await api.post("/api/automation/actions", {
        data: {
          position_id: primary.id,
          kind: "send_reply",
          target_external_id: "synthetic-thread-primary",
          trigger_source: "g4_unknown_probe",
          template_id: lowRiskTemplate.id,
          outreach: {
            message: "我的地点偏好是上海。",
            claims: [
              {
                text: "上海",
                source_path: "preferences.locations.value",
              },
            ],
            forbidden_flags: [],
          },
          logical_period: "g4-unknown",
        },
      }),
    );
    await expect
      .poll(
        async () =>
          (await actions(api)).find((item) => item.id === unknown.id)?.status,
        { timeout: 20_000 },
      )
      .toBe("unknown");
    expect(fixture.sendAttempts().some((attempt) => !attempt.confirmed)).toBe(
      true,
    );
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(
      (await actions(api)).filter((item) => item.id === unknown.id),
    ).toHaveLength(1);

    await control.locator("#take-over").click();
    await expect(control.locator("#status")).toContainText("已停止");
    const stopProbe = await json<ActionItem>(
      await api.post("/api/automation/actions", {
        data: {
          position_id: primary.id,
          kind: "send_reply",
          target_external_id: "synthetic-thread-primary",
          trigger_source: "g4_stop_probe",
          template_id: lowRiskTemplate.id,
          outreach: {
            message: "我的地点偏好是上海。",
            claims: [
              {
                text: "上海",
                source_path: "preferences.locations.value",
              },
            ],
            forbidden_flags: [],
          },
          logical_period: "g4-stop",
        },
      }),
    );
    await control.locator("#emergency-stop").click();
    await expect
      .poll(
        async () =>
          (await actions(api)).find((item) => item.id === stopProbe.id)?.status,
      )
      .toBe("cancelled");
    const stoppedSettings = await json<{
      enabled: boolean;
      emergency_stopped: boolean;
    }>(await api.get("/api/automation/settings"));
    expect(stoppedSettings).toMatchObject({
      enabled: false,
      emergency_stopped: true,
    });

    expect(
      (
        await api.post("/api/automation/settings/connector", {
          data: { enabled: true },
        })
      ).ok(),
    ).toBeTruthy();
    await control.locator("#open-boss").click();
    await expect
      .poll(() => control.evaluate(() => window.jobpilot.status()))
      .toMatchObject({ connectorState: "ready", stopped: false });
    const boss = electronApp
      .windows()
      .find(
        (window) =>
          window !== control && window.url().startsWith(fixture.origin),
      );
    expect(boss).toBeDefined();
    if (!boss) throw new Error("boss_window_missing");
    await expect(boss).toHaveURL(/\/web\/geek\/jobs(?:\?.*)?$/u);
    await boss.goto(`${fixture.origin}/dom-changed`);
    await expect
      .poll(
        async () => {
          const response = await api.get("/api/automation/connector-status");
          return (await json<{ state: string }>(response)).state;
        },
        { timeout: 10_000 },
      )
      .toBe("incompatible");
    const degradedSettings = await json<{ enabled: boolean }>(
      await api.get("/api/automation/settings"),
    );
    expect(degradedSettings.enabled).toBe(false);
    await expect
      .poll(
        async () => {
          const notifications = await json<
            Array<{ displayed_at: string | null }>
          >(await api.get("/api/automation/notifications"));
          return notifications.some((item) => item.displayed_at !== null);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
  } finally {
    await electronApp.close();
    await api.dispose();
    await fixture.close();
  }
});
