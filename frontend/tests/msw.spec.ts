import { http, HttpResponse } from 'msw'
import { expect, it } from 'vitest'

import { server } from './setup'
import { getProfile } from '../src/api/client'

it('intercepts the project API boundary', async () => {
  server.use(
    http.get('http://localhost/api/health/live', () => HttpResponse.json({ status: 'ok' })),
  )
  const response = await fetch('http://localhost/api/health/live')
  expect(await response.json()).toEqual({ status: 'ok' })
})

it('uses MSW through the generated OpenAPI client', async () => {
  server.use(
    http.get('*/api/profile', () =>
      HttpResponse.json(
        { code: 'profile_not_found', message: 'synthetic', request_id: 'synthetic' },
        { status: 404 },
      ),
    ),
  )
  expect(await getProfile()).toBeNull()
})
