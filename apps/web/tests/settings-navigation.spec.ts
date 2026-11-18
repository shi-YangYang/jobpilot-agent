import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import AppNavigation from '../src/components/AppNavigation.vue'
import ModelSettings from '../src/components/ModelSettings.vue'
import { server } from './setup'
enableAutoUnmount(afterEach)
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 30))
  await flushPromises()
}
function modelState() {
  server.use(
    http.get('http://localhost/api/model-settings', () =>
      HttpResponse.json({
        editable: true,
        provider: 'openai-compatible',
        base_url: 'https://synthetic.invalid',
        model: 'saved-id',
        configured: true,
      }),
    ),
  )
}
describe('设置导航与模型列表', () => {
  it('设置展开四项独立路由，进入子项才通知窄屏关闭', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        '/',
        '/settings/models',
        '/settings/assistant',
        '/settings/templates',
        '/settings/general',
      ].map((path) => ({ path, component: { template: '<div />' } })),
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(AppNavigation, { global: { plugins: [ElementPlus, router] } })
    await wrapper.get('.el-sub-menu__title').trigger('click')
    await settle()
    expect(wrapper.emitted('navigate')).toBeUndefined()
    expect(wrapper.findAll('.el-sub-menu .el-menu-item').map((x) => x.text())).toEqual([
      '模型',
      '求职助手',
      '消息模板',
      '通用',
    ])
    await wrapper.findAll('.el-sub-menu .el-menu-item')[0].trigger('click')
    await settle()
    expect(router.currentRoute.value.path).toBe('/settings/models')
    expect(wrapper.emitted('navigate')).toHaveLength(1)
    expect(wrapper.get('.el-sub-menu .el-menu-item.is-active').text()).toBe('模型')
  })
  it('按当前连接获取全部ID，不显示供应商按钮；模型可手动输入', async () => {
    modelState()
    let body: unknown
    server.use(
      http.post('http://localhost/api/model-settings/models', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ models: ['vendor/chat', 'vendor/reason'] })
      }),
    )
    const wrapper = mount(ModelSettings, { global: { plugins: [ElementPlus] } })
    await settle()
    expect(wrapper.text()).not.toContain('DeepSeek')
    await wrapper
      .findAll('button')
      .find((x) => x.text() === '获取模型')!
      .trigger('click')
    await settle()
    expect(body).toEqual({ base_url: 'https://synthetic.invalid', api_key: '', clear_key: false })
    expect(wrapper.text()).toContain('已获取 2 个模型')
    const selector = wrapper
      .findAllComponents({ name: 'ElSelect' })
      .find((x) => x.props('ariaLabel') === '模型名称')!
    expect(selector.props('allowCreate')).toBe(true)
    expect(
      selector.findAllComponents({ name: 'ElOption' }).map((x) => x.props('value') as string),
    ).toEqual(['vendor/chat', 'vendor/reason'])
  })
  it('更换连接后忽略旧列表响应', async () => {
    modelState()
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post('http://localhost/api/model-settings/models', async () => {
        await pending
        return HttpResponse.json({ models: ['stale-id'] })
      }),
    )
    const wrapper = mount(ModelSettings, { global: { plugins: [ElementPlus] } })
    await settle()
    await wrapper
      .findAll('button')
      .find((x) => x.text() === '获取模型')!
      .trigger('click')
    await settle()
    await wrapper.get('input[aria-label="模型服务地址"]').setValue('https://changed.invalid')
    release()
    await settle()
    expect(wrapper.text()).not.toContain('已获取')
    expect(
      wrapper.findAllComponents({ name: 'ElOption' }).some((x) => x.props('value') === 'stale-id'),
    ).toBe(false)
    expect(wrapper.get('input[aria-label="模型 API Key"]').attributes('placeholder')).toBe(
      '请输入 API Key',
    )
  })
})
