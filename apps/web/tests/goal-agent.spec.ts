import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ElementPlus from 'element-plus'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import GoalPanel from '../src/components/GoalPanel.vue'
import ModelSettings from '../src/components/ModelSettings.vue'
import { server } from './setup'
enableAutoUnmount(afterEach)

describe('目标与模型入口', () => {
  it('显示求职目标、确认范围、暂停和反馈', async () => {
    server.use(
      http.get('http://localhost/api/goals', () =>
        HttpResponse.json([
          {
            id: 'synthetic',
            text: '上海岗位',
            status: 'awaiting_confirmation',
            version: 1,
            plan: {
              scope: { keywords: ['Python'], city: '上海', excluded_companies: ['合成排除公司'] },
            },
            feedback: [],
            observations: [],
            position_ids: [],
            summary: '等待确认',
            waiting_reason: '仅授权找岗',
            search_authorized: false,
            mode: 'demo',
          },
        ]),
      ),
    )
    const wrapper = mount(GoalPanel, {
      global: {
        plugins: [
          ElementPlus,
          [
            VueQueryPlugin,
            { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
          ],
        ],
        stubs: { RouterLink: true },
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 40))
    await flushPromises()
    expect(wrapper.get('h3').text()).toBe('上海岗位')
    expect(wrapper.text()).not.toContain('示例决策')
    expect(wrapper.text()).toContain('合成排除公司')
    expect(wrapper.text()).toContain('不授权发送消息')
    const confirm = wrapper.findAll('button').find((button) => button.text() === '确认计划并开始')!
    expect(confirm.attributes('disabled')).toBeDefined()
    expect(wrapper.find('input[aria-label="补充反馈"]').exists()).toBe(true)
  })
  it('密钥只接受输入，保存后清空并提示重启', async () => {
    let saved: unknown
    server.use(
      http.get('http://localhost/api/model-settings', () =>
        HttpResponse.json({
          editable: true,
          provider: 'openai-compatible',
          base_url: 'https://api.deepseek.com',
          model: 'deepseek-flash',
          configured: true,
        }),
      ),
      http.put('http://localhost/api/model-settings', async ({ request }) => {
        saved = await request.json()
        return HttpResponse.json({
          editable: true,
          provider: 'openai-compatible',
          base_url: 'https://api.deepseek.com',
          model: 'deepseek-flash',
          configured: true,
          restart_required: true,
        })
      }),
    )
    const wrapper = mount(ModelSettings, { global: { plugins: [ElementPlus] } })
    await new Promise((resolve) => setTimeout(resolve, 30))
    await flushPromises()
    const key = wrapper.find('input[aria-label="模型 API Key"]')
    expect(key.attributes('type')).toBe('password')
    await key.setValue('synthetic-key')
    await wrapper.find('form').trigger('submit')
    await new Promise((resolve) => setTimeout(resolve, 30))
    await flushPromises()
    expect(saved).toMatchObject({ api_key: 'synthetic-key', model: 'deepseek-flash' })
    expect((key.element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).toContain('重启应用后生效')
  })
})
