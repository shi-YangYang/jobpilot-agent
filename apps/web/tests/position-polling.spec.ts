import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import PositionView from '../src/views/PositionView.vue'
import { server } from './setup'

const base = {
  id: '00000000-0000-4000-8000-000000000010',
  title: '后端工程师',
  company: '合成科技',
  location: '上海',
  application_status: 'saved',
  interview_stage: null,
  last_contact_at: null,
  follow_up_at: null,
  next_action: null,
  latest_succeeded_job_id: null,
  created_at: '2026-08-21T00:00:00Z',
  updated_at: '2026-08-21T00:00:00Z',
  jd_text: '岗位：后端工程师\n岗位职责：API 开发\n任职要求：Python',
  corrections: [],
}

describe('PositionView polling', () => {
  it('starts the first evaluation for a position imported by read-only sync', async () => {
    let evaluationRequests = 0
    server.use(
      http.get('http://localhost/api/positions/:id', () =>
        HttpResponse.json({ ...base, jobs: [] }),
      ),
      http.post('http://localhost/api/positions/:id/evaluations', () => {
        evaluationRequests += 1
        return HttpResponse.json(
          {
            job_id: '00000000-0000-4000-8000-000000000011',
            status: 'queued',
            poll_url: '/api/evaluations/00000000-0000-4000-8000-000000000011',
          },
          { status: 202 },
        )
      }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(PositionView, {
      props: { id: base.id },
      global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('岗位尚未评估')
    const start = wrapper.findAll('button').find((button) => button.text().includes('开始评估'))
    expect(start).toBeDefined()
    await start?.trigger('click')
    await flushPromises()
    expect(evaluationRequests).toBe(1)
  })

  it.each([{ reasons: ['现有 Python 项目经验匹配主要职责'] }, { reasons: [] as string[] }])(
    'stops polling with real reasons or an explicit absence: $reasons',
    async ({ reasons }) => {
      let calls = 0
      server.use(
        http.get('http://localhost/api/positions/:id', () => {
          calls += 1
          const queued = calls === 1
          return HttpResponse.json({
            ...base,
            next_action: '准备合成项目的系统设计说明',
            latest_succeeded_job_id: queued ? null : '00000000-0000-4000-8000-000000000011',
            jobs: [
              {
                id: '00000000-0000-4000-8000-000000000011',
                position_id: base.id,
                previous_job_id: null,
                status: queued ? 'queued' : 'succeeded',
                progress_stage: queued ? 'queued' : 'completed',
                queued_at: '2026-08-21T00:00:00Z',
                started_at: queued ? null : '2026-08-21T00:00:01Z',
                finished_at: queued ? null : '2026-08-21T00:00:02Z',
                queue_ms: 5,
                execution_ms: 20,
                retry_ms: 0,
                error_code: null,
                error_summary: null,
                prompt_version: 'job-analysis-v0.1',
                scoring_version: 'match-v0.1',
                provider: 'fake',
                model: 'jobpilot-fake-v0.1',
                input_tokens: 20,
                output_tokens: 20,
                provider_requests: 2,
                estimated_cost_usd: null,
                result: queued
                  ? null
                  : {
                      parsed_job: Object.fromEntries(
                        [
                          'title',
                          'company',
                          'location',
                          'salary',
                          'responsibilities',
                          'required_skills',
                          'preferred_skills',
                          'experience_requirement',
                          'education_requirement',
                          'risk_signals',
                        ].map((key) => [
                          key,
                          key === 'title'
                            ? {
                                value: '后端工程师',
                                status: 'extracted',
                                evidence: [
                                  { source_type: 'jd', source_path: 'title', quote: '后端工程师' },
                                ],
                              }
                            : { value: null, status: 'unknown', evidence: [] },
                        ]),
                      ),
                      evidence_items: [
                        {
                          requirement: 'Docker',
                          dimension: 'core_skills',
                          requirement_type: 'required',
                          importance: 2,
                          status: 'unknown',
                          jd_evidence: {
                            source_type: 'jd',
                            source_path: 'skills',
                            quote: 'Docker',
                          },
                          profile_evidence: null,
                          ambiguous: false,
                          hard_preference: false,
                        },
                      ],
                      dimension_scores: [],
                      total_score: 50,
                      evidence_coverage: 0,
                      confidence: 0,
                      recommendation: 'caution',
                      reasons,
                      hard_conflicts: [],
                      gaps: [],
                      requested_information: ['Docker'],
                      interview_prep: [],
                      generated_at: '2026-08-21T00:00:02Z',
                      scoring_version: 'match-v0.1',
                    },
              },
            ],
          })
        }),
      )
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/', component: { template: '<div />' } }],
      })
      await router.push('/')
      await router.isReady()
      const wrapper = mount(PositionView, {
        props: { id: base.id },
        global: {
          plugins: [[VueQueryPlugin, { queryClient }], router],
          stubs: { RouterLink: true },
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      await flushPromises()
      expect(wrapper.text()).toContain('信息未知')
      expect(wrapper.get('[aria-label="投递建议"]').text()).toContain(
        reasons.length ? reasons[0] : '这次评估没有提供主要理由',
      )
      expect(wrapper.get('[aria-label="当前进展与下一步"]').text()).toContain(
        '准备合成项目的系统设计说明',
      )
      expect(wrapper.get('[aria-label="投递建议"]').text()).not.toContain('置信度')
      const terminalCalls = calls
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      expect(calls).toBe(terminalCalls)
    },
  )

  it('shows stored UTC times in Shanghai and omits unchanged times from a partial update', async () => {
    let patched: Record<string, unknown> | undefined
    server.use(
      http.get('http://localhost/api/positions/:id', () =>
        HttpResponse.json({
          ...base,
          last_contact_at: '2026-08-21T02:30:00Z',
          follow_up_at: '2026-08-21T03:45:00Z',
          jobs: [],
        }),
      ),
      http.patch('http://localhost/api/positions/:id/tracking', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ ...base, ...patched })
      }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(PositionView, {
      props: { id: base.id },
      global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('最近联系时间')
    const datePickers = wrapper.findAllComponents({ name: 'ElDatePicker' })
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Shanghai')
    expect(datePickers[0].props('modelValue')).toBe('2026-08-21T10:30')
    expect(datePickers[1].props('modelValue')).toBe('2026-08-21T11:45')
    await wrapper.get('input[placeholder="例如：准备系统设计题"]').setValue('只更新行动')
    await flushPromises()
    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('保存进度'))
    expect(saveButton).toBeDefined()
    await saveButton!.trigger('click')
    await flushPromises()

    expect(patched).toEqual({ next_action: '只更新行动' })
  })

  it('does not submit an empty tracking patch when no field changed', async () => {
    let patchCalls = 0
    server.use(
      http.get('http://localhost/api/positions/:id', () =>
        HttpResponse.json({ ...base, jobs: [] }),
      ),
      http.patch('http://localhost/api/positions/:id/tracking', () => {
        patchCalls += 1
        return HttpResponse.json(base)
      }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(PositionView, {
      props: { id: base.id },
      global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
    })
    await flushPromises()

    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('保存进度'))
    expect(saveButton).toBeDefined()
    expect(saveButton!.attributes()).toHaveProperty('disabled')
    await saveButton!.trigger('click')
    await flushPromises()
    expect(patchCalls).toBe(0)
  })

  it('converts both edited Shanghai times to UTC across a date boundary', async () => {
    let patched: Record<string, unknown> | undefined
    server.use(
      http.get('http://localhost/api/positions/:id', () =>
        HttpResponse.json({
          ...base,
          last_contact_at: '2026-08-21T02:30:00Z',
          follow_up_at: '2026-08-21T18:30:00Z',
          jobs: [],
        }),
      ),
      http.patch('http://localhost/api/positions/:id/tracking', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ ...base, ...patched })
      }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(PositionView, {
      props: { id: base.id },
      global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
    })
    await flushPromises()

    const datePickers = wrapper.findAllComponents({ name: 'ElDatePicker' })
    expect(datePickers[0].props('modelValue')).toBe('2026-08-21T10:30')
    expect(datePickers[1].props('modelValue')).toBe('2026-08-22T02:30')
    const lastContactPickerVm = datePickers[0].vm as unknown as {
      $emit: (event: string, value: string) => void
    }
    const followUpPickerVm = datePickers[1].vm as unknown as {
      $emit: (event: string, value: string) => void
    }
    lastContactPickerVm.$emit('update:modelValue', '2026-08-21T12:15')
    followUpPickerVm.$emit('update:modelValue', '2026-08-22T04:45')
    await flushPromises()
    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('保存进度'))
    await saveButton!.trigger('click')
    await flushPromises()

    expect(patched).toEqual({
      last_contact_at: '2026-08-21T04:15:00.000Z',
      follow_up_at: '2026-08-21T20:45:00.000Z',
    })
  })

  it.each([
    { pickerIndex: 0, expected: { last_contact_at: null } },
    { pickerIndex: 1, expected: { follow_up_at: null } },
  ])('clears tracking time $pickerIndex without submitting its sibling', async (testCase) => {
    let patched: Record<string, unknown> | undefined
    server.use(
      http.get('http://localhost/api/positions/:id', () =>
        HttpResponse.json({
          ...base,
          last_contact_at: '2026-08-21T02:30:00Z',
          follow_up_at: '2026-08-21T03:45:00Z',
          jobs: [],
        }),
      ),
      http.patch('http://localhost/api/positions/:id/tracking', async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ ...base, ...patched })
      }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
    await router.push('/')
    await router.isReady()
    const wrapper = mount(PositionView, {
      props: { id: base.id },
      global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
    })
    await flushPromises()

    const datePickers = wrapper.findAllComponents({ name: 'ElDatePicker' })
    const pickerVm = datePickers[testCase.pickerIndex].vm as unknown as {
      $emit: (event: string, value: string) => void
    }
    pickerVm.$emit('update:modelValue', '')
    await flushPromises()
    const saveButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('保存进度'))
    await saveButton!.trigger('click')
    await flushPromises()

    expect(patched).toEqual(testCase.expected)
  })
})
