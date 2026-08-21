import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'

import ProfileView from '../src/views/ProfileView.vue'
import { server } from './setup'

describe('ProfileView', () => {
  it('creates a structured profile and keeps empty fields explicit', async () => {
    let saved: Record<string, unknown> | undefined
    server.use(
      http.get('http://localhost/api/profile', () =>
        HttpResponse.json(
          { code: 'profile_not_found', message: '尚未创建', request_id: 'synthetic' },
          { status: 404 },
        ),
      ),
      http.put('http://localhost/api/profile', async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({
          ...saved,
          id: '00000000-0000-4000-8000-000000000001',
          version: 1,
          created_at: '2026-08-21T00:00:00Z',
          updated_at: '2026-08-21T00:00:00Z',
        })
      }),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = mount(ProfileView, {
      global: { plugins: [[VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()
    const inputs = wrapper.findAll('input')
    await inputs[0].setValue('后端工程师')
    const textareas = wrapper.findAll('textarea')
    await textareas[0].setValue('Python, FastAPI')
    await wrapper
      .find('input[placeholder="例如：偏好平台工程、基础设施"]')
      .setValue('平台工程, 基础设施')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(saved?.target_roles).toEqual([{ name: '后端工程师', source: 'user' }])
    expect(saved?.education).toEqual([])
    expect(saved?.preferences).toMatchObject({
      role_preferences: {
        value: ['平台工程', '基础设施'],
        strength: 'soft',
        source: 'user',
      },
    })
  })

  it('echoes saved role preferences in the structured form', async () => {
    server.use(
      http.get('http://localhost/api/profile', () =>
        HttpResponse.json({
          target_roles: [],
          skills: [],
          total_years: null,
          projects: [],
          education: [],
          preferences: {
            locations: null,
            salary_min: null,
            work_mode: null,
            role_preferences: {
              value: ['平台工程', '基础设施'],
              strength: 'soft',
              source: 'user',
            },
          },
          field_sources: { preferences: 'user' },
          id: '00000000-0000-4000-8000-000000000001',
          version: 2,
          created_at: '2026-08-21T00:00:00Z',
          updated_at: '2026-08-21T01:00:00Z',
        }),
      ),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = mount(ProfileView, {
      global: { plugins: [[VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()

    const rolePreferenceInput = wrapper.find('input[placeholder="例如：偏好平台工程、基础设施"]')
    expect((rolePreferenceInput.element as HTMLInputElement).value).toBe('平台工程, 基础设施')
  })
})
