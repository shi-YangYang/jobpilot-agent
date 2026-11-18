import GeneralSettingsView from '../src/views/GeneralSettingsView.vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { http, HttpResponse } from 'msw'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import App from '../src/App.vue'
import AutomationSettingsView from '../src/views/AutomationSettingsView.vue'
import CalendarView from '../src/views/CalendarView.vue'
import ConversationView from '../src/views/ConversationView.vue'
import PipelineView from '../src/views/PipelineView.vue'
import { server } from './setup'
import { useDesktop } from '../src/desktop'
import { withinAssistantWindow } from '../src/assistant-status'
enableAutoUnmount(afterEach)
beforeEach(() =>
  server.use(
    http.get('http://localhost/api/model-settings', () =>
      HttpResponse.json({
        editable: false,
        provider: 'fake',
        base_url: 'https://api.deepseek.com',
        model: 'deepseek-flash',
        configured: false,
      }),
    ),
  ),
)

const desktopActions = vi.hoisted(() => ({
  retry: vi.fn(() => Promise.resolve()),
  openBoss: vi.fn(() => Promise.resolve()),
  takeOverBoss: vi.fn(() => Promise.resolve()),
  clearBossSession: vi.fn(() => Promise.resolve()),
  emergencyStop: vi.fn(() => Promise.resolve()),
  getAutostart: vi.fn(() => Promise.resolve(false)),
  setAutostart: vi.fn(() => Promise.resolve()),
}))

vi.mock('../src/desktop', async () => {
  const { ref } = await import('vue')
  const state = ref({
    phase: 'ready',
    backendReady: true,
    desktopConnected: true,
    connectorState: 'ready',
    bossWindowState: 'ready',
    emergencyStopped: false,
    developerMode: false,
    riskConfirmed: true,
    errorCode: null,
    safeMessage: null,
    availableActions: [],
    updatedAt: '2026-08-29T00:00:00Z',
  })
  return {
    useDesktop: () => ({
      available: true,
      state,
      ...desktopActions,
    }),
  }
})

const settings = {
  id: '00000000-0000-4000-8000-000000000100',
  risk_acknowledged: false,
  risk_ack_at: null,
  risk_ack_version: null,
  enabled: false,
  emergency_stopped: false,
  timezone: 'Asia/Shanghai',
  window_start: '09:00',
  window_end: '18:00',
  minimum_score: 75,
  minimum_coverage: 0.6,
  daily_evaluation_limit: 50,
  daily_contact_limit: 20,
  daily_provider_request_limit: 200,
  daily_token_limit: 1000000,
  daily_cost_limit_usd: 10,
  run_page_limit: 5,
  run_job_limit: 50,
  run_action_limit: 20,
  run_duration_seconds: 1800,
  policy_version: 1,
  automation_available: false,
  configured: false,
  created_at: '2026-08-22T00:00:00Z',
  updated_at: '2026-08-22T00:00:00Z',
}

function buttonsWithExactAccessibleName(root: ParentNode, name: string): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('button.el-button')].filter((button) => {
    const accessibleName = (button.getAttribute('aria-label') ?? button.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    return accessibleName === name
  })
}

beforeEach(() => {
  server.use(
    http.get('http://localhost/api/automation/approvals', () => HttpResponse.json([])),
    http.get('http://localhost/api/automation/runs', () => HttpResponse.json([])),
    http.get('http://localhost/api/positions/:id', () =>
      HttpResponse.json({ title: '合成岗位', company: '合成公司' }),
    ),
  )
})
async function conversationWrapper(tab = 'approvals') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: ConversationView }],
  })
  await router.push({ path: '/', query: { tab } })
  await router.isReady()
  return mount(ConversationView, { global: { plugins: [router] } })
}

describe('controlled automation UI', () => {
  it('shows the unofficial risk gate and every missing enablement fact', async () => {
    server.use(
      http.get('http://localhost/api/automation/settings', () => HttpResponse.json(settings)),
      http.get('http://localhost/api/automation/search-tasks', () =>
        HttpResponse.json([
          {
            id: '00000000-0000-4000-8000-000000000099',
            name: '合成后端岗位',
            keywords: ['后端'],
            city: '上海',
            salary_min: 20000,
            salary_max: 30000,
            experience: '3-5年',
            education: '本科',
            excluded_companies: ['禁止公司'],
            enabled: false,
            version: 1,
            last_run_at: null,
            created_at: '2026-08-22T00:00:00Z',
            updated_at: '2026-08-22T00:00:00Z',
          },
        ]),
      ),
      http.get('http://localhost/api/automation/templates', () => HttpResponse.json([])),
      http.get('http://localhost/api/automation/connector-status', () =>
        HttpResponse.json({
          official: false,
          version: 'boss-web-v2026.08',
          state: 'disabled',
          last_success_at: null,
        }),
      ),
    )
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    expect(wrapper.text()).not.toContain('首次授权确认')
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '开始求职助手')!
      .trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('非官方自动化可能触发账号限制')
    expect(wrapper.text()).toContain('风险确认')
    expect(wrapper.text()).toContain('参与找岗的条件')
    expect(wrapper.text()).toContain('已批准首条消息模板')
    expect(wrapper.text()).toContain('本地加密密钥')
    expect(wrapper.text()).toContain('尚未开始找岗')
    expect(wrapper.text()).toContain('每日模型请求上限')
    expect(wrapper.text()).toContain('每日模型用量上限（Token）')
    expect(wrapper.text()).toContain('每日费用上限')
    expect(wrapper.text()).toContain('单批页面上限')
    expect(wrapper.text()).toContain('单批岗位上限')
    expect(wrapper.text()).toContain('单批动作上限')
    expect(wrapper.text()).toContain('单批时长上限')
    expect(wrapper.text()).toContain('保存编辑')
    expect(wrapper.text()).toContain('删除任务')
    expect(wrapper.text()).not.toContain('桌面与 BOSS 工作区')
    const general = mount(GeneralSettingsView)
    await flushPromises()
    const settingsRoot = general.element as HTMLElement
    expect(buttonsWithExactAccessibleName(settingsRoot, '打开/返回 BOSS 工作区')).toHaveLength(0)
    expect(buttonsWithExactAccessibleName(settingsRoot, '由我接管 BOSS')).toHaveLength(1)
    expect(buttonsWithExactAccessibleName(settingsRoot, '退出 BOSS 并清除登录状态')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('创建配对码')
    expect(wrapper.text()).not.toContain('Windows Companion 配对')
    expect(wrapper.text()).not.toContain('只读同步当前页')
  })

  it('keeps one exact BOSS workspace entry in the global shell on the settings route', async () => {
    server.use(
      http.get('http://localhost/api/automation/settings', () => HttpResponse.json(settings)),
      http.get('http://localhost/api/automation/search-tasks', () =>
        HttpResponse.json([
          {
            id: '00000000-0000-4000-8000-000000000099',
            name: '合成后端岗位',
            keywords: ['后端'],
            city: '上海',
            salary_min: 20000,
            salary_max: 30000,
            experience: '3-5年',
            education: '本科',
            excluded_companies: ['禁止公司'],
            enabled: false,
            version: 1,
            last_run_at: null,
            created_at: '2026-08-22T00:00:00Z',
            updated_at: '2026-08-22T00:00:00Z',
          },
        ]),
      ),
      http.get('http://localhost/api/automation/templates', () => HttpResponse.json([])),
      http.get('http://localhost/api/automation/connector-status', () =>
        HttpResponse.json({
          official: false,
          version: 'boss-web-v2026.08',
          state: 'disabled',
          last_success_at: null,
        }),
      ),
    )
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/profile', component: { template: '<div />' } },
        { path: '/automation/pipeline', component: { template: '<div />' } },
        { path: '/automation/conversations', component: { template: '<div />' } },
        { path: '/automation/calendar', component: { template: '<div />' } },
        { path: '/automation/notifications', component: { template: '<div />' } },
        { path: '/automation/stats', component: { template: '<div />' } },
        { path: '/automation/settings', component: AutomationSettingsView },
      ],
    })
    await router.push('/automation/settings')
    await router.isReady()

    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.find('[aria-label="桌面运行状态"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="首次使用引导"]').exists()).toBe(false)
    expect(wrapper.findAll('aside nav .el-menu-item')).toHaveLength(8)
    expect(wrapper.findAll('aside nav .el-sub-menu')).toHaveLength(1)
    expect(wrapper.findAll('aside nav .el-sub-menu .el-menu-item')).toHaveLength(4)
    expect(wrapper.get('main.main').text()).not.toContain('桌面与 BOSS 工作区')
    const general = mount(GeneralSettingsView)
    await flushPromises()
    const settingsSurface = general
    expect(
      buttonsWithExactAccessibleName(
        settingsSurface.element as HTMLElement,
        '打开/返回 BOSS 工作区',
      ),
    ).toHaveLength(0)
    expect(
      buttonsWithExactAccessibleName(settingsSurface.element as HTMLElement, '由我接管 BOSS'),
    ).toHaveLength(1)
    expect(
      buttonsWithExactAccessibleName(
        settingsSurface.element as HTMLElement,
        '退出 BOSS 并清除登录状态',
      ),
    ).toHaveLength(1)
  })

  it('renders UTC calendar values in Asia/Shanghai and exposes all three modes', async () => {
    server.use(
      http.get('http://localhost/api/automation/calendar/agenda', () =>
        HttpResponse.json([
          {
            id: 'calendar:00000000-0000-4000-8000-000000000101',
            position_id: '00000000-0000-4000-8000-000000000102',
            kind: 'interview',
            status: 'pending',
            start_at: '2026-08-22T01:00:00Z',
            end_at: '2026-08-22T02:00:00Z',
            timezone: 'Asia/Shanghai',
            details: { meeting_link: 'https://meet.example.invalid/synthetic' },
            source: 'calendar',
            conflict: true,
          },
          {
            id: 'follow-up:00000000-0000-4000-8000-000000000103',
            position_id: '00000000-0000-4000-8000-000000000102',
            kind: 'follow_up',
            status: 'scheduled',
            start_at: '2026-08-23T01:00:00Z',
            end_at: null,
            timezone: 'Asia/Shanghai',
            details: { once_only: true },
            source: 'follow_up',
            conflict: false,
          },
          {
            id: 'user-task:00000000-0000-4000-8000-000000000104',
            position_id: '00000000-0000-4000-8000-000000000102',
            kind: 'send_attachment',
            status: 'pending',
            start_at: '2026-08-22T03:00:00Z',
            end_at: null,
            timezone: 'Asia/Shanghai',
            details: { summary: '附件需要逐次批准' },
            source: 'user_task',
            conflict: false,
          },
        ]),
      ),
    )
    const wrapper = mount(CalendarView)
    await flushPromises()
    expect(wrapper.text()).toContain('月')
    expect(wrapper.text()).toContain('周')
    expect(wrapper.text()).toContain('近期安排')
    expect(wrapper.text()).toMatch(/9:00/)
    expect(wrapper.text()).toContain('检测到日程冲突')
    expect(wrapper.text()).toContain('由我确认')
    expect(wrapper.text()).not.toContain('48 小时单次跟进')
    expect(wrapper.text()).toContain('待办：发送个人资料')

    await wrapper.find('input[value="month"]').setValue()
    await flushPromises()
    expect(wrapper.text()).toContain('月视图')
    expect(wrapper.text()).not.toContain('近期安排')
    await wrapper.find('input[value="week"]').setValue()
    await flushPromises()
    expect(wrapper.text()).toContain('周视图')
  })

  it('keeps salary approval pending and does not imply an external action', async () => {
    server.use(
      http.get('http://localhost/api/automation/conversations', () => HttpResponse.json([])),
      http.get('http://localhost/api/automation/approvals', () =>
        HttpResponse.json([
          {
            id: '00000000-0000-4000-8000-000000000103',
            kind: 'inbound_salary',
            source: 'conversation',
            position_id: '00000000-0000-4000-8000-000000000102',
            related_action_id: null,
            summary: '招聘者问题需要人工确认后回复。',
            status: 'pending',
            decision_at: null,
            created_at: '2026-08-22T00:00:00Z',
          },
        ]),
      ),
    )
    const wrapper = await conversationWrapper()
    await flushPromises()
    expect(wrapper.text()).toContain('薪资沟通')
    expect(wrapper.text()).toContain('招聘者问题需要人工确认后回复')
    expect(wrapper.text()).toContain('确认本次操作')
    expect(wrapper.text()).toContain('拒绝')
    expect(wrapper.text()).not.toContain('已发送')
    expect(wrapper.text()).not.toContain('删除全部聊天')
  })

  it('exposes per-message deletion and a versioned per-recipient attachment approval path', async () => {
    server.use(
      http.get('http://localhost/api/automation/conversations', () =>
        HttpResponse.json([
          {
            id: '00000000-0000-4000-8000-000000000201',
            position_id: '00000000-0000-4000-8000-000000000202',
            platform: 'boss',
            status: 'active',
            follow_up_sent_at: null,
            messages: [
              {
                id: '00000000-0000-4000-8000-000000000203',
                sender: 'recruiter',
                direction: 'inbound',
                platform_time: '2026-08-22T01:00:00Z',
                body: '合成消息',
                decryptable: true,
                intent: 'received',
                status: 'synced',
              },
            ],
            created_at: '2026-08-22T00:00:00Z',
            updated_at: '2026-08-22T01:00:00Z',
          },
        ]),
      ),
      http.get('http://localhost/api/automation/approvals', () => HttpResponse.json([])),
    )
    const wrapper = await conversationWrapper('chats')
    await flushPromises()
    expect(wrapper.text()).toContain('删除此条')
    expect(wrapper.text()).toContain('删除该岗位聊天')
    expect(wrapper.text()).toContain('选择附件')
    expect(wrapper.find('input[aria-label="附件路径"]').exists()).toBe(false)
    expect(wrapper.find('input[aria-label="文件版本"]').exists()).toBe(false)
    const selectAttachment = vi.fn(() =>
      Promise.resolve({
        id: 'synthetic-approval',
        summary: '向合成公司发送 synthetic.pdf',
        fileName: 'synthetic.pdf',
      }),
    )
    window.jobpilotDesktop = { selectAttachment } as unknown as JobPilotDesktopBridge
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '选择附件')!
      .trigger('click')
    await flushPromises()
    expect(selectAttachment).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('确认本次发送')
    expect(wrapper.text()).not.toContain('已发送')
    delete window.jobpilotDesktop
  })

  it('shows discovery, evaluation, approvals and fully traceable external actions', async () => {
    server.use(
      http.get('http://localhost/api/automation/pipeline', () =>
        HttpResponse.json([
          {
            id: '00000000-0000-4000-8000-000000000301',
            title: '平台工程师',
            company: '合成科技',
            application_status: 'chatting',
            latest_score: 82,
            recommendation: 'recommend',
            updated_at: '2026-08-22T02:00:00Z',
          },
        ]),
      ),
      http.get(
        'http://localhost/api/automation/pipeline/00000000-0000-4000-8000-000000000301/timeline',
        () =>
          HttpResponse.json([
            {
              id: 'synthetic-action',
              type: 'send_outreach',
              status: 'succeeded',
              occurred_at: '2026-08-22T02:00:00Z',
              safe_summary: '外部动作：send_outreach；结果：sent',
              evaluation_job_id: 'synthetic-evaluation',
              template_id: 'synthetic-template',
              template_version: 3,
              actual_content: '你好，我熟悉 Python。',
              fact_sources: ['skills.0.name'],
              policy_snapshot: { version: 4, minimum_score: '75' },
              result_code: 'sent',
            },
          ]),
      ),
    )
    const wrapper = mount(PipelineView)
    await flushPromises()
    const timelineButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('时间线'))
    expect(timelineButton).toBeTruthy()
    await timelineButton!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('岗位时间线')
    expect(wrapper.text()).toContain('实际内容：你好，我熟悉 Python。')
    expect(wrapper.text()).toContain('评估：synthetic-evaluation')
    expect(wrapper.text()).toContain('版本 3')
    expect(wrapper.text()).toContain('事实来源：skills.0.name')
  })
})

it('stops immediately without a confirmation dialog', async () => {
  const { ElMessageBox } = await import('element-plus')
  const confirmation = vi.spyOn(ElMessageBox, 'confirm')
  server.use(
    http.get('http://localhost/api/automation/settings', () =>
      HttpResponse.json({ ...settings, enabled: true }),
    ),
    http.get('http://localhost/api/automation/search-tasks', () => HttpResponse.json([])),
    http.get('http://localhost/api/automation/templates', () => HttpResponse.json([])),
    http.get('http://localhost/api/automation/connector-status', () =>
      HttpResponse.json({ state: 'ready' }),
    ),
  )
  const wrapper = mount(AutomationSettingsView)
  await flushPromises()
  await wrapper
    .findAll('button')
    .find((button) => button.text() === '紧急停止')!
    .trigger('click')
  await flushPromises()
  expect(desktopActions.emergencyStop).toHaveBeenCalled()
  expect(confirmation).not.toHaveBeenCalled()
  confirmation.mockRestore()
})

it('keeps approvals usable when the independent chat list fails', async () => {
  server.use(
    http.get(
      'http://localhost/api/automation/conversations',
      () => new HttpResponse(null, { status: 503 }),
    ),
    http.get('http://localhost/api/automation/approvals', () => HttpResponse.json([])),
  )
  const wrapper = await conversationWrapper()
  await flushPromises()
  expect(wrapper.text()).toContain('暂无待确认事项')
  expect(wrapper.text()).not.toContain('暂时无法加载')
})

const searchCondition = {
  id: '00000000-0000-4000-8000-000000000099',
  name: '合成条件',
  keywords: ['Python'],
  city: '上海',
  salary_min: null,
  salary_max: null,
  experience: null,
  education: null,
  excluded_companies: [],
  enabled: true,
  version: 1,
  last_run_at: null,
  created_at: '2026-08-22T00:00:00Z',
  updated_at: '2026-08-22T00:00:00Z',
}
const readySettings = {
  ...settings,
  risk_acknowledged: true,
  automation_available: true,
  configured: true,
  window_start: '00:00',
  window_end: '23:59:59',
}
function assistantFixture(initialTasks = [searchCondition]) {
  const savedTasks = initialTasks.map((task) => ({ ...task }))
  let savedSettings = { ...readySettings }
  let currentRuns: Record<string, unknown>[] = []
  const calls: string[] = []
  server.use(
    http.get('http://localhost/api/automation/settings', () => HttpResponse.json(savedSettings)),
    http.put('http://localhost/api/automation/settings', async ({ request }) => {
      calls.push('settings')
      savedSettings = { ...savedSettings, ...((await request.json()) as object) }
      return HttpResponse.json(savedSettings)
    }),
    http.get('http://localhost/api/automation/search-tasks', () => HttpResponse.json(savedTasks)),
    http.put('http://localhost/api/automation/search-tasks/:id', async ({ request }) => {
      calls.push('task')
      savedTasks[0] = { ...searchCondition, ...((await request.json()) as object) }
      return HttpResponse.json(savedTasks[0])
    }),
    http.post('http://localhost/api/automation/search-tasks', async ({ request }) => {
      calls.push('new-task')
      const created = { ...searchCondition, ...((await request.json()) as object) }
      savedTasks.push(created)
      return HttpResponse.json(created)
    }),
    http.get('http://localhost/api/automation/templates', () =>
      HttpResponse.json([{ id: 'template', enabled: true, approved: true, kind: 'outreach' }]),
    ),
    http.get('http://localhost/api/automation/connector-status', () =>
      HttpResponse.json({ state: 'ready' }),
    ),
    http.post('http://localhost/api/automation/settings/connector', () => {
      calls.push('authorize')
      savedSettings.enabled = true
      return HttpResponse.json(savedSettings)
    }),
    http.get('http://localhost/api/automation/runs', () => HttpResponse.json(currentRuns)),
    http.post('http://localhost/api/automation/runs', () => {
      calls.push('run')
      currentRuns = [
        { id: 'run', search_task_id: searchCondition.id, status: 'planned', stop_reason: null },
      ]
      return HttpResponse.json(currentRuns[0])
    }),
  )
  return {
    calls,
    tasks: () => savedTasks,
    runs: (rows: Record<string, unknown>[]) => {
      currentRuns = rows
    },
  }
}
function startButton(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('button').find((button) => button.text() === '开始求职助手')!
}

describe('assistant current conditions and live state', () => {
  it('saves a first visible condition before authorizing and running, with double click protection', async () => {
    const fixture = assistantFixture([])
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    await wrapper.get('input[placeholder="后端, Python"]').setValue('Go，平台')
    await wrapper.get('input[placeholder="上海"]').setValue('杭州')
    await startButton(wrapper).trigger('click')
    await startButton(wrapper).trigger('click')
    await flushPromises()
    expect(fixture.calls).toEqual(['new-task', 'settings', 'authorize', 'run'])
    expect(fixture.tasks()[0]).toMatchObject({ keywords: ['Go', '平台'], city: '杭州' })
    expect(startButton(wrapper).attributes()).toHaveProperty('disabled')
    expect(wrapper.get('[aria-label="求职助手状态"]').text()).toContain('已安排')
  })

  it('saves an edited condition before the secondary single-condition start', async () => {
    const fixture = assistantFixture()
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    expect(wrapper.find('input[placeholder="后端, Python"]').exists()).toBe(false)
    await wrapper.get('input[aria-label="任务关键词"]').setValue('Rust')
    await wrapper.get('input[aria-label="任务城市"]').setValue('成都')
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '仅运行此条件')!
      .trigger('click')
    await flushPromises()
    expect(fixture.calls).toEqual(['task', 'settings', 'authorize', 'run'])
    expect(fixture.tasks()[0]).toMatchObject({ keywords: ['Rust'], city: '成都' })
  })

  it.each(['task', 'settings'])('creates zero runs when %s saving fails', async (failure) => {
    const fixture = assistantFixture()
    server.use(
      http.put(
        `http://localhost/api/automation/${failure === 'task' ? 'search-tasks/:id' : 'settings'}`,
        () => HttpResponse.json({ message: '合成保存失败' }, { status: 422 }),
      ),
    )
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    await wrapper.get('input[aria-label="任务关键词"]').setValue('Go')
    await startButton(wrapper).trigger('click')
    await flushPromises()
    expect(fixture.calls).not.toContain('run')
    expect(fixture.calls).not.toContain('authorize')
    expect(wrapper.text()).toContain('未创建运行：合成保存失败')
  })

  it('rejects an empty edited condition without saving or running', async () => {
    const fixture = assistantFixture()
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    await wrapper.get('input[aria-label="任务关键词"]').setValue(' , ')
    await startButton(wrapper).trigger('click')
    await flushPromises()
    expect(fixture.calls).toEqual([])
    expect(wrapper.text()).toContain('请填写找岗关键词')
  })

  it('explains authorization when the server refuses a run at the time boundary', async () => {
    const fixture = assistantFixture()
    server.use(
      http.post('http://localhost/api/automation/runs', () =>
        HttpResponse.json({ message: '当前不在用户允许的自动化时段内。' }, { status: 409 }),
      ),
    )
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    await startButton(wrapper).trigger('click')
    await flushPromises()
    expect(fixture.calls).toEqual(['settings', 'authorize'])
    expect(wrapper.text()).toContain(
      '助手已获授权，设置已保存，未创建运行：当前不在用户允许的自动化时段内。',
    )
  })

  it('refreshes running, failed, unknown and takeover states without losing edits or retrying', async () => {
    const fixture = assistantFixture()
    let approvalPending = true
    server.use(
      http.get('http://localhost/api/automation/approvals', () =>
        HttpResponse.json([
          {
            id: 'unknown-approval',
            kind: 'unknown_action_result',
            status: approvalPending ? 'pending' : 'approved',
          },
        ]),
      ),
    )
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    await wrapper.get('input[aria-label="任务城市"]').setValue('未保存城市')
    const status = () => wrapper.get('[aria-label="求职助手状态"]').text()
    for (const [value, label] of [
      ['running', '正在找岗'],
      ['failed', '找岗失败'],
      ['unknown', '结果不确定'],
    ]) {
      fixture.runs([
        {
          id: 'run',
          search_task_id: searchCondition.id,
          status: value,
          stop_reason: value === 'failed' ? 'synthetic_failure' : null,
        },
      ])
      await new Promise((resolve) => setTimeout(resolve, 3100))
      await flushPromises()
      expect(status()).toContain(label)
      expect((wrapper.get('input[aria-label="任务城市"]').element as HTMLInputElement).value).toBe(
        '未保存城市',
      )
    }
    expect(status()).toContain('不会自动重试')
    expect(startButton(wrapper).attributes()).toHaveProperty('disabled')
    expect(fixture.calls).toEqual([])
    expect(wrapper.get('a[href="/automation/conversations?tab=approvals"]').text()).toContain(
      '核对不确定结果',
    )
    approvalPending = false
    await new Promise((resolve) => setTimeout(resolve, 3100))
    await flushPromises()
    expect(status()).toContain('原动作保持不确定')
    expect(startButton(wrapper).attributes()).not.toHaveProperty('disabled')
    expect(fixture.calls).toEqual([])
    const state = useDesktop().state.value!
    Object.assign(state, { bossWindowState: 'paused', connectorState: 'paused' })
    await flushPromises()
    expect(status()).toContain('人工接管')
    Object.assign(state, { bossWindowState: 'ready', connectorState: 'ready' })
    wrapper.unmount()
  }, 18000)

  it('does not authorize or run if emergency stop occurs during saving', async () => {
    const fixture = assistantFixture()
    let release: () => void = () => {}
    let saving = false
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.put('http://localhost/api/automation/settings', async () => {
        saving = true
        await gate
        return HttpResponse.json(readySettings)
      }),
    )
    const wrapper = mount(AutomationSettingsView)
    await flushPromises()
    await startButton(wrapper).trigger('click')
    await vi.waitFor(() => expect(saving).toBe(true))
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '紧急停止')!
      .trigger('click')
    await flushPromises()
    release()
    await flushPromises()
    expect(fixture.calls).not.toContain('authorize')
    expect(fixture.calls).not.toContain('run')
    expect(wrapper.text()).toContain('本次开始已取消')
  })

  it('matches daytime and overnight window boundaries in the selected timezone', () => {
    expect(
      withinAssistantWindow('Asia/Shanghai', '09:00', '18:00', new Date('2026-11-16T00:59:59Z')),
    ).toBe(false)
    expect(
      withinAssistantWindow('Asia/Shanghai', '09:00', '18:00', new Date('2026-11-16T10:00:00Z')),
    ).toBe(true)
    expect(
      withinAssistantWindow('Asia/Shanghai', '09:00', '18:00', new Date('2026-11-16T10:00:01Z')),
    ).toBe(false)
    expect(
      withinAssistantWindow('Asia/Shanghai', '22:00', '02:00', new Date('2026-11-16T17:00:00Z')),
    ).toBe(true)
  })
})

it('records unknown-result review without claiming a queued external action', async () => {
  const { ElMessage } = await import('element-plus')
  const notice = vi.spyOn(ElMessage, 'success')
  let decision: unknown
  let pending = true
  server.use(
    http.get('http://localhost/api/automation/conversations', () => HttpResponse.json([])),
    http.get('http://localhost/api/automation/approvals', () =>
      HttpResponse.json(
        pending
          ? [
              {
                id: 'unknown-approval',
                kind: 'unknown_action_result',
                status: 'pending',
                summary: '平台动作结果未知，禁止自动重试，请人工核对。',
              },
            ]
          : [],
      ),
    ),
    http.post(
      'http://localhost/api/automation/approvals/unknown-approval/decision',
      async ({ request }) => {
        decision = await request.json()
        pending = false
        return HttpResponse.json({ status: 'approved' })
      },
    ),
  )
  const wrapper = await conversationWrapper()
  await flushPromises()
  await wrapper
    .findAll('button')
    .find((button) => button.text() === '已在 BOSS 核对')!
    .trigger('click')
  await flushPromises()
  expect(decision).toEqual({ decision: 'approved' })
  expect(notice).toHaveBeenCalledWith('已记录人工核对；原动作不会重试。')
  expect(wrapper.text()).toContain('暂无待确认事项')
  notice.mockRestore()
})
