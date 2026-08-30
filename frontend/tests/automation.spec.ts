import { flushPromises, mount } from '@vue/test-utils'
import { http, HttpResponse } from 'msw'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'

import App from '../src/App.vue'
import AutomationSettingsView from '../src/views/AutomationSettingsView.vue'
import CalendarView from '../src/views/CalendarView.vue'
import ConversationView from '../src/views/ConversationView.vue'
import PipelineView from '../src/views/PipelineView.vue'
import { server } from './setup'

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
  const { readonly, ref } = await import('vue')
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
      state: readonly(state),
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
    expect(wrapper.text()).toContain('BOSS Connector 是非官方实验性自动化')
    expect(wrapper.text()).toContain('风险确认')
    expect(wrapper.text()).toContain('已启用搜索任务')
    expect(wrapper.text()).toContain('已批准首条消息模板')
    expect(wrapper.text()).toContain('本地加密密钥')
    expect(wrapper.text()).toContain('默认关闭')
    expect(wrapper.text()).toContain('每日 Provider 请求上限')
    expect(wrapper.text()).toContain('每日 Token 上限')
    expect(wrapper.text()).toContain('每日费用上限')
    expect(wrapper.text()).toContain('单批页面上限')
    expect(wrapper.text()).toContain('单批岗位上限')
    expect(wrapper.text()).toContain('单批动作上限')
    expect(wrapper.text()).toContain('单批时长上限')
    expect(wrapper.text()).toContain('保存编辑')
    expect(wrapper.text()).toContain('删除任务')
    expect(wrapper.text()).toContain('桌面与 BOSS 工作区')
    const settingsRoot = wrapper.element as HTMLElement
    expect(buttonsWithExactAccessibleName(settingsRoot, '打开/返回 BOSS 工作区')).toHaveLength(0)
    expect(buttonsWithExactAccessibleName(settingsRoot, '由我接管 BOSS')).toHaveLength(1)
    expect(buttonsWithExactAccessibleName(settingsRoot, '退出并清除 BOSS Session')).toHaveLength(1)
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

    const shell = wrapper.element as HTMLElement
    expect(shell.querySelectorAll('button.el-button')).toHaveLength(11)
    expect(buttonsWithExactAccessibleName(shell, '打开/返回 BOSS 工作区')).toHaveLength(1)
    const status = wrapper.get('[aria-label="桌面运行状态"]')
    expect(
      buttonsWithExactAccessibleName(status.element as HTMLElement, '打开/返回 BOSS 工作区'),
    ).toHaveLength(1)
    const settingsSurface = wrapper.get('main.main')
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
        '退出并清除 BOSS Session',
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
    expect(wrapper.text()).toContain('列表')
    expect(wrapper.text()).toMatch(/9:00/)
    expect(wrapper.text()).toContain('检测到日程冲突')
    expect(wrapper.text()).toContain('由我确认')
    expect(wrapper.text()).toContain('48 小时单次跟进')
    expect(wrapper.text()).toContain('用户待办：send_attachment')

    await wrapper.find('input[value="month"]').setValue()
    await flushPromises()
    expect(wrapper.text()).toContain('月视图')
    expect(wrapper.text()).not.toContain('列表视图')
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
    const wrapper = mount(ConversationView)
    await flushPromises()
    expect(wrapper.text()).toContain('inbound_salary')
    expect(wrapper.text()).toContain('招聘者问题需要人工确认后回复')
    expect(wrapper.text()).toContain('逐次批准')
    expect(wrapper.text()).toContain('拒绝')
    expect(wrapper.text()).not.toContain('已发送')
    expect(wrapper.text()).toContain('删除全部聊天')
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
    const wrapper = mount(ConversationView)
    await flushPromises()
    expect(wrapper.text()).toContain('删除此条')
    expect(wrapper.text()).toContain('删除该岗位聊天')
    expect(wrapper.text()).toContain('选择个人资料并逐次批准')
    expect(wrapper.text()).toContain('发起本次附件批准')
    expect(wrapper.text()).toContain('批准前动作数保持为零')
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
      .find((button) => button.text().includes('统一时间线'))
    expect(timelineButton).toBeTruthy()
    await timelineButton!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('完整统一时间线')
    expect(wrapper.text()).toContain('实际内容：你好，我熟悉 Python。')
    expect(wrapper.text()).toContain('评估：synthetic-evaluation')
    expect(wrapper.text()).toContain('版本 3')
    expect(wrapper.text()).toContain('事实来源：skills.0.name')
  })
})
