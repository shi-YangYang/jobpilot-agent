import { expect, test, type APIResponse, type Page } from "@playwright/test";

const phase = process.env.SPEC002_G4_PHASE;

interface PipelineItem {
  id: string;
  title: string | null;
  company: string | null;
  latest_score: string | null;
}

interface ActionItem {
  id: string;
  position_id: string | null;
  evaluation_job_id: string | null;
  template_id: string | null;
  kind: string;
  status: string;
  result_code: string | null;
  payload: { outreach?: { message?: string } } | null;
}

interface ConversationItem {
  id: string;
  position_id: string;
  messages: Array<{
    id: string;
    body: string | null;
    direction: string;
  }>;
}

async function json<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as T;
}

async function p95(page: Page, path: string, samples = 30): Promise<number> {
  const elapsed: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    const start = performance.now();
    const response = await page.request.get(path);
    expect(response.ok()).toBeTruthy();
    elapsed.push(performance.now() - start);
  }
  elapsed.sort((left, right) => left - right);
  return (
    elapsed[Math.ceil(elapsed.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY
  );
}

test.use({ timezoneId: "Asia/Shanghai" });

test("G4 setup creates one bounded run for the packaged Companion", async ({
  page,
}) => {
  test.skip(phase !== "setup", "setup phase only");
  const profile = await page.request.put("/api/profile", {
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
        locations: { value: ["上海"], strength: "soft", source: "user" },
        salary_min: null,
        work_mode: null,
        role_preferences: null,
      },
      field_sources: { skills: "user" },
    },
  });
  expect(profile.ok()).toBeTruthy();
  const task = await json<{ id: string }>(
    await page.request.post("/api/automation/search-tasks", {
      data: {
        name: "G4 合成工程岗位",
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
      name: "G4 首次联系",
      body: "你好，我是{{role}}，熟悉{{skill}}。",
      tone: "专业简洁",
    },
    {
      kind: "low_risk_reply",
      name: "G4 地点回复",
      body: "我的地点偏好是{{location}}。",
      tone: "专业简洁",
    },
    {
      kind: "follow_up",
      name: "G4 单次跟进",
      body: "您好，想礼貌跟进一次。",
      tone: "礼貌简洁",
    },
  ]) {
    expect(
      (
        await page.request.post("/api/automation/templates", {
          data: {
            ...template,
            forbidden_terms: [],
            approved: true,
            enabled: true,
          },
        })
      ).ok(),
    ).toBeTruthy();
  }
  expect(
    (
      await page.request.put("/api/automation/settings", {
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
  ).toBeTruthy();
  expect(
    (
      await page.request.post("/api/automation/settings/connector", {
        data: { enabled: true },
      })
    ).ok(),
  ).toBeTruthy();
  const run = await json<{ id: string; status: string }>(
    await page.request.post("/api/automation/runs", {
      data: { search_task_id: task.id, kind: "immediate" },
    }),
  );
  expect(run.status).toBe("planned");
  const actions = await json<ActionItem[]>(
    await page.request.get("/api/automation/actions"),
  );
  expect(
    actions.some(
      (action) =>
        action.kind === "open_search" &&
        action.status === "planned" &&
        action.payload !== null,
    ),
  ).toBe(true);
});

test("G4 verification proves the complete synthetic product boundary", async ({
  page,
}) => {
  test.skip(phase !== "verify", "verification phase only");
  const pipeline = await json<PipelineItem[]>(
    await page.request.get("/api/automation/pipeline"),
  );
  expect(pipeline).toHaveLength(2);
  expect(pipeline.every((item) => item.latest_score !== null)).toBe(true);
  const primary = pipeline.find((item) => item.title === "后端工程师");
  const followup = pipeline.find((item) => item.title === "平台工程师");
  expect(primary).toBeDefined();
  expect(followup).toBeDefined();

  const actions = await json<ActionItem[]>(
    await page.request.get("/api/automation/actions"),
  );
  expect(
    actions.filter(
      (item) => item.kind === "send_outreach" && item.status === "succeeded",
    ),
  ).toHaveLength(2);
  expect(
    actions.some(
      (item) => item.kind === "send_reply" && item.status === "succeeded",
    ),
  ).toBe(true);
  expect(
    actions.filter(
      (item) => item.kind === "send_follow_up" && item.status === "succeeded",
    ),
  ).toHaveLength(1);
  expect(
    actions.some(
      (item) =>
        item.status === "unknown" &&
        item.result_code === "confirmation_timeout",
    ),
  ).toBe(true);
  expect(
    actions.some(
      (item) =>
        item.status === "cancelled" && item.result_code === "emergency_stop",
    ),
  ).toBe(true);
  expect(
    actions.every(
      (item) =>
        !item.payload?.outreach?.message?.includes(
          "SYNTHETIC_G4_PRIVATE_RESUME",
        ) &&
        !item.payload?.outreach?.message?.includes("简历") &&
        !item.payload?.outreach?.message?.includes("微信"),
    ),
  ).toBe(true);

  const timeline = await json<
    Array<{
      type: string;
      status: string;
      evaluation_job_id: string | null;
      template_id: string | null;
      actual_content: string | null;
      fact_sources: string[];
      policy_snapshot: Record<string, unknown> | null;
      result_code: string | null;
    }>
  >(await page.request.get(`/api/automation/pipeline/${primary!.id}/timeline`));
  expect(timeline.some((item) => item.type === "discovery")).toBe(true);
  expect(timeline.some((item) => item.type === "evaluation")).toBe(true);
  expect(
    timeline.some(
      (item) =>
        item.type === "send_outreach" &&
        item.evaluation_job_id !== null &&
        item.template_id !== null &&
        item.actual_content !== null &&
        item.fact_sources.length > 0 &&
        item.policy_snapshot !== null &&
        item.result_code !== null,
    ),
  ).toBe(true);

  let conversations = await json<ConversationItem[]>(
    await page.request.get("/api/automation/conversations"),
  );
  expect(conversations).toHaveLength(2);
  const primaryConversation = conversations.find(
    (item) => item.position_id === primary!.id,
  );
  const followupConversation = conversations.find(
    (item) => item.position_id === followup!.id,
  );
  expect(
    primaryConversation?.messages.some((item) => item.direction === "inbound"),
  ).toBe(true);
  expect(
    followupConversation?.messages.some(
      (item) => item.direction === "outbound",
    ),
  ).toBe(true);

  const approvals = await json<Array<{ kind: string; status: string }>>(
    await page.request.get("/api/automation/approvals"),
  );
  expect(
    approvals.some(
      (item) => item.kind === "inbound_attachment" && item.status === "pending",
    ),
  ).toBe(true);
  expect(
    approvals.some(
      (item) =>
        item.kind === "unknown_action_result" && item.status === "pending",
    ),
  ).toBe(true);
  const calendar = await json<Array<{ kind: string; status: string }>>(
    await page.request.get("/api/automation/calendar"),
  );
  expect(
    calendar.some(
      (item) => item.kind === "interview" && item.status === "pending",
    ),
  ).toBe(true);
  const notifications = await json<
    Array<{ safe_summary: string; displayed_at: string | null }>
  >(await page.request.get("/api/automation/notifications"));
  expect(notifications.some((item) => item.displayed_at !== null)).toBe(true);
  expect(
    notifications.every(
      (item) =>
        !item.safe_summary.includes("SYNTHETIC_G4_PRIVATE_RESUME") &&
        !item.safe_summary.includes("简历") &&
        !item.safe_summary.includes("微信"),
    ),
  ).toBe(true);

  const connector = await json<{ state: string }>(
    await page.request.get("/api/automation/connector-status"),
  );
  expect(connector.state).toBe("incompatible");
  const settings = await json<{ enabled: boolean }>(
    await page.request.get("/api/automation/settings"),
  );
  expect(settings.enabled).toBe(false);
  await page.goto("/automation/pipeline");
  await expect(page.getByText("后端工程师").first()).toBeVisible();
  await page.goto("/automation/calendar");
  await expect(page.getByText("待确认", { exact: true }).first()).toBeVisible();
  await page.goto("/automation/conversations");
  await expect(
    page.getByText("SYNTHETIC_G4_PRIVATE_RESUME", { exact: false }),
  ).toBeVisible();

  expect(await p95(page, "/api/automation/pipeline")).toBeLessThan(500);
  expect(await p95(page, "/api/automation/notifications")).toBeLessThan(500);
  expect(await p95(page, "/api/automation/calendar")).toBeLessThan(500);

  const privateMessage = primaryConversation!.messages.find((item) =>
    item.body?.includes("SYNTHETIC_G4_PRIVATE_RESUME"),
  );
  expect(privateMessage).toBeDefined();
  expect(
    (
      await page.request.delete(
        `/api/automation/conversations/${primaryConversation!.id}/messages/${privateMessage!.id}`,
      )
    ).status(),
  ).toBe(204);
  conversations = await json<ConversationItem[]>(
    await page.request.get("/api/automation/conversations"),
  );
  expect(
    conversations
      .flatMap((item) => item.messages)
      .some((item) => item.id === privateMessage!.id),
  ).toBe(false);

  expect(
    (
      await page.request.delete(
        `/api/automation/conversations/position/${primary!.id}`,
      )
    ).status(),
  ).toBe(204);
  conversations = await json<ConversationItem[]>(
    await page.request.get("/api/automation/conversations"),
  );
  expect(
    conversations.find((item) => item.position_id === primary!.id)?.messages,
  ).toHaveLength(0);

  expect(
    (await page.request.delete("/api/automation/conversations")).status(),
  ).toBe(204);
  conversations = await json<ConversationItem[]>(
    await page.request.get("/api/automation/conversations"),
  );
  expect(conversations.every((item) => item.messages.length === 0)).toBe(true);
});
