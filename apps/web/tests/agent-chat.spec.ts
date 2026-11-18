import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ChatComposer from '../src/components/ChatComposer.vue'
import ChatMarkdown from '../src/components/ChatMarkdown.vue'
import ChatView from '../src/views/ChatView.vue'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { http, HttpResponse } from 'msw'
import { server } from './setup'
enableAutoUnmount(afterEach)
describe('聊天输入与安全展示', () => {
  it('空草稿选择功能只填入可编辑提示，不发送请求', async () => {
    const w = mount(ChatComposer, {
      props: { modelValue: '', busy: false, positions: [] },
      global: { stubs: { RouterLink: true } },
    })
    await w.get('[aria-label="选择求职功能"]').trigger('click')
    await w.findAll('[role="menuitem"]')[2].trigger('click')
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['查看当前求职进展'])
    expect(w.emitted('send')).toBeUndefined()
  })
  it('功能选择不提交，Esc关闭、取消保留草稿，菜单键盘可达', async () => {
    const w = mount(ChatComposer, {
      props: { modelValue: '保留的草稿', busy: false, positions: [] },
      global: { stubs: { RouterLink: true } },
      attachTo: document.body,
    })
    await w.get('[aria-label="选择求职功能"]').trigger('click')
    expect(w.findAll('[role="menuitem"]').map((x) => x.text())).toEqual([
      '找岗位',
      '分析岗位',
      '查看求职进展',
      '调整求职条件',
    ])
    await w.get('[aria-label="选择求职功能"]').trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement?.textContent).toBe('找岗位')
    await w.findAll('[role="menuitem"]')[2].trigger('click')
    expect(w.emitted('send')).toBeUndefined()
    expect(w.get('textarea').element.value).toBe('保留的草稿')
    await w.get('form').trigger('submit')
    expect(w.emitted('send')?.[0]).toEqual(['progress', null])
    await w.get('[aria-label="取消功能选择"]').trigger('click')
    await w.get('[aria-label="选择求职功能"]').trigger('click')
    await w.get('.chat-menu').trigger('keydown', { key: 'Escape' })
    expect(w.find('[role="menu"]').exists()).toBe(false)
    expect(w.get('textarea').element.value).toBe('保留的草稿')
  })
  it('中文输入、换行不误发；处理期间允许编辑草稿', async () => {
    const w = mount(ChatComposer, { props: { modelValue: '中文条件', busy: false, positions: [] } })
    const input = w.get('textarea')
    await input.trigger('compositionstart')
    await input.trigger('keydown', { key: 'Enter' })
    await input.trigger('compositionend')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(w.emitted('send')).toBeUndefined()
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('send')).toHaveLength(1)
    await w.setProps({ busy: true })
    expect(input.attributes('disabled')).toBeUndefined()
    expect(w.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  })
  it('HTML与危险链接仅为文本，业务链接及Markdown正常展示', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    const w = mount(ChatMarkdown, {
      props: {
        text: '**证据**\n- 已知\n1. 第一步\n2. 第二步\n3. 第三步\n<script>alert(1)</script>\n[危险](javascript:alert)\n[岗位](/positions/abc)',
      },
      global: { plugins: [router] },
    })
    await flushPromises()
    expect(w.find('script').exists()).toBe(false)
    expect(w.find('a[href^="javascript"]').exists()).toBe(false)
    expect(w.findAll('ol')).toHaveLength(1)
    expect(w.findAll('ol li')).toHaveLength(3)
    expect(w.get('strong').text()).toBe('证据')
    expect(w.get('a').attributes('href')).toBe('/positions/abc')
  })
})

describe('acceptance 会话输入状态边界', () => {
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
    await flushPromises()
  }
  const goal = (id: string) => ({
    id,
    title: id,
    text: '',
    status: 'paused',
    version: 1,
    feedback: [],
    observations: [],
    position_ids: [],
    plan: {},
    summary: '',
    search_authorized: false,
    mode: 'demo',
    waiting_reason: null,
  })
  async function setup(path = '/chat') {
    server.use(
      http.get('http://localhost/api/goals', () =>
        HttpResponse.json([goal('first'), goal('second')]),
      ),
      http.get('http://localhost/api/goals/:id/messages', () => HttpResponse.json([])),
      http.get('http://localhost/api/config/provider', () =>
        HttpResponse.json({ configured: true, using_fake: true }),
      ),
      http.get('http://localhost/api/positions', () =>
        HttpResponse.json({
          items: [{ id: 'position-one', title: '合成岗位', company: '合成公司' }],
          total: 1,
        }),
      ),
    )
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/chat', component: ChatView }],
    })
    await router.push(path)
    await router.isReady()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = mount(ChatView, {
      global: { plugins: [router, [VueQueryPlugin, { queryClient }]] },
    })
    await settle()
    return { wrapper, router, queryClient }
  }
  it('新会话首次发送失败仍保留功能与岗位选择以供重试', async () => {
    server.use(
      http.post('http://localhost/api/goals/conversations', () => HttpResponse.json(goal('first'))),
      http.post('http://localhost/api/goals/:id/messages', () =>
        HttpResponse.json({ message: '请先暂停当前目标。' }, { status: 409 }),
      ),
    )
    const { wrapper: w, queryClient } = await setup()
    try {
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[1].trigger('click')
      await w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').setValue('position-one')
      await w.get('textarea').setValue('请解释这个合成岗位')
      await w.get('form').trigger('submit')
      await settle()
      expect(w.text()).toContain('请先暂停当前目标。')
      expect(w.get('textarea').element.value).toBe('请解释这个合成岗位')
      expect(w.find('[aria-label="取消功能选择"]').exists()).toBe(true)
      expect(w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').element.value).toBe('position-one')
    } finally {
      w.unmount()
      queryClient.clear()
    }
  })
  it('另一会话晚到的发送成功不清除当前会话功能选择', async () => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post('http://localhost/api/goals/:id/messages', async () => {
        await pending
        return HttpResponse.json(goal('first'))
      }),
    )
    const { wrapper: w, router, queryClient } = await setup('/chat?id=first')
    try {
      await w.get('textarea').setValue('第一段的消息')
      await w.get('form').trigger('submit')
      await settle()
      await router.push('/chat?id=second')
      await settle()
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[1].trigger('click')
      await w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').setValue('position-one')
      await w.get('textarea').setValue('第二段的草稿')
      release()
      await settle()
      expect(w.get('textarea').element.value).toBe('第二段的草稿')
      expect(w.find('[aria-label="取消功能选择"]').exists()).toBe(true)
      expect(w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').element.value).toBe('position-one')
    } finally {
      release()
      w.unmount()
      queryClient.clear()
    }
  })
  it('rework 同一会话发送期间编辑功能和正文不被成功响应清空', async () => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.post('http://localhost/api/goals/:id/messages', async () => {
        await pending
        return HttpResponse.json(goal('first'))
      }),
    )
    const { wrapper: w, router, queryClient } = await setup('/chat?id=first')
    try {
      await w.get('textarea').setValue('原正文')
      await w.get('form').trigger('submit')
      await settle()
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[1].trigger('click')
      await w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').setValue('position-one')
      // Returning to identical text still represents a new draft version.
      await w.get('textarea').setValue('新正文')
      await w.get('textarea').setValue('原正文')
      release()
      await settle()
      await router.push('/chat?id=second')
      await settle()
      await router.push('/chat?id=first')
      await settle()
      expect(w.get('textarea').element.value).toBe('原正文')
      expect(w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').element.value).toBe('position-one')
      await w.get('[aria-label="取消功能选择"]').trigger('click')
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[1].trigger('click')
      expect(w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').element.value).toBe('')
    } finally {
      release()
      w.unmount()
      queryClient.clear()
    }
  })

  it('rework 建立会话期间的新草稿随id迁移且失败重试保留完整请求', async () => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const bodies: Record<string, unknown>[] = []
    server.use(
      http.post('http://localhost/api/goals/conversations', async () => {
        await pending
        return HttpResponse.json(goal('first'))
      }),
      http.post('http://localhost/api/goals/:id/messages', async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({ message: '合成失败' }, { status: 409 })
      }),
    )
    const { wrapper: w, router, queryClient } = await setup()
    try {
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[1].trigger('click')
      await w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').setValue('position-one')
      await w.get('form').trigger('submit')
      await settle()
      await w.get('textarea').setValue('创建期间的新正文')
      release()
      await settle()
      expect(router.currentRoute.value.query.id).toBe('first')
      expect(w.get('textarea').element.value).toBe('创建期间的新正文')
      expect(w.get<HTMLSelectElement>('[aria-label="选择分析岗位"]').element.value).toBe('position-one')
      await w.get('form').trigger('submit')
      await settle()
      await w.get('form').trigger('submit')
      await settle()
      expect(bodies[1]).toEqual(bodies[2])
      expect(bodies[1]).toMatchObject({
        text: '创建期间的新正文',
        intent: 'analyze',
        position_id: 'position-one',
      })
      expect(bodies[0].request_id).not.toBe(bodies[1].request_id)
    } finally {
      release()
      w.unmount()
      queryClient.clear()
    }
  })
  it('acceptance2 创建会话时切换到另一草稿，成功仅清除原会话', async () => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => { release = resolve })
    const requests: Record<string, unknown>[] = []
    server.use(
      http.post('http://localhost/api/goals/conversations', async () => {
        await pending
        return HttpResponse.json(goal('first'))
      }),
      http.post('http://localhost/api/goals/:id/messages', async ({ request }) => {
        requests.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json(goal('first'))
      }),
    )
    const { wrapper: w, router, queryClient } = await setup()
    try {
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[2].trigger('click')
      await w.get('textarea').setValue('原会话查看进度')
      expect(requests).toHaveLength(0)
      await w.get('form').trigger('submit')
      await settle()
      await router.push('/chat?id=second')
      await settle()
      await w.get('[aria-label="选择求职功能"]').trigger('click')
      await w.findAll('[role="menuitem"]')[3].trigger('click')
      await w.get('textarea').setValue('另一会话的成都草稿')
      release()
      await settle()
      expect(router.currentRoute.value.query.id).toBe('second')
      expect(w.get('textarea').element.value).toBe('另一会话的成都草稿')
      expect(w.get('.chat-intent').text()).toContain('调整求职条件')
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ text: '原会话查看进度', intent: 'progress' })
      await router.push('/chat?id=first')
      await settle()
      expect(w.get('textarea').element.value).toBe('')
      expect(w.find('.chat-intent').exists()).toBe(false)
    } finally {
      release()
      w.unmount()
      queryClient.clear()
    }
  })

  it('responsive 宽屏进入窄屏收起，窄屏主动展开保持，再次进入窄屏收起并清理监听', async () => {
    const originalWidth = window.innerWidth
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const resize = async (width: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      window.dispatchEvent(new Event('resize'))
      await settle()
    }
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    const { wrapper: w, queryClient } = await setup('/chat?id=first')
    try {
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await resize(761)
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await resize(760)
      expect(w.get('.chat-history').classes()).not.toContain('is-open')
      await resize(390)
      expect(w.get('.chat-history').classes()).not.toContain('is-open')
      expect(w.find('[aria-label="选择求职功能"]').exists()).toBe(true)
      await w.get('[aria-label="切换会话列表"]').trigger('click')
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await resize(400)
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await resize(900)
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await w.get('[aria-label="切换会话列表"]').trigger('click')
      await w.get('[aria-label="切换会话列表"]').trigger('click')
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await resize(760)
      expect(w.get('.chat-history').classes()).not.toContain('is-open')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
      w.unmount()
      queryClient.clear()
      const resizeListener = addListener.mock.calls.find(([event]) => event === 'resize')?.[1]
      try {
        expect(resizeListener).toBeDefined()
        expect(removeListener).toHaveBeenCalledWith('resize', resizeListener)
      } finally {
        addListener.mockRestore()
        removeListener.mockRestore()
      }
    }
  })

  it('responsive 初始窄屏收起会话栏，仍允许主动展开和关闭', async () => {
    const originalWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    const { wrapper: w, queryClient } = await setup('/chat?id=first')
    try {
      expect(w.get('.chat-history').classes()).not.toContain('is-open')
      await w.get('[aria-label="切换会话列表"]').trigger('click')
      expect(w.get('.chat-history').classes()).toContain('is-open')
      await w.get('[aria-label="切换会话列表"]').trigger('click')
      expect(w.get('.chat-history').classes()).not.toContain('is-open')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
      w.unmount()
      queryClient.clear()
    }
  })
})
