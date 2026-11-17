import createClient from 'openapi-fetch'

import type { components, paths } from './schema'

export type Profile = components['schemas']['ProfileRead']
export type ProfileWrite = components['schemas']['ProfileWrite']
export type PositionList = components['schemas']['PositionList']
export type PositionDetail = components['schemas']['PositionDetail']
export type PositionSummary = components['schemas']['PositionSummary']
export type Job = components['schemas']['EvaluationJobRead']
export type TrackingPatch = components['schemas']['TrackingPatch']
export type CorrectionCreate = components['schemas']['CorrectionCreate']

const client = createClient<paths>({
  baseUrl: import.meta.env.MODE === 'test' ? 'http://localhost' : '',
  fetch: (request) => globalThis.fetch(request),
})

function newIdempotencyKey(): string {
  if (typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return `browser-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

interface APIError {
  message?: string
}

function unwrap<T>(response: { data?: T; error?: unknown }): T {
  if (response.data !== undefined) return response.data
  const error = response.error as APIError | undefined
  throw new Error(error?.message ?? '请求失败，请稍后重试。')
}

export async function getProfile(): Promise<Profile | null> {
  const response = await client.GET('/api/profile')
  if (response.response.status === 404) return null
  return unwrap(response)
}

export async function saveProfile(body: ProfileWrite): Promise<Profile> {
  return unwrap(await client.PUT('/api/profile', { body }))
}

export async function getPositions(
  status?: string,
  scope?: 'favorites' | 'applications' | 'archived' | 'unknown',
  stage?: 'applied' | 'interviewing' | 'offered' | 'rejected',
  query?: string,
  page = 1,
): Promise<PositionList> {
  return unwrap(
    await client.GET('/api/positions', {
      params: { query: { application_status: status, scope, stage, query, page, page_size: 20 } },
    }),
  )
}

export async function createEvaluation(jdText: string) {
  return unwrap(
    await client.POST('/api/evaluations', {
      body: { jd_text: jdText },
      params: { header: { 'Idempotency-Key': newIdempotencyKey() } },
    }),
  )
}

export async function getPosition(id: string): Promise<PositionDetail> {
  return unwrap(
    await client.GET('/api/positions/{position_id}', { params: { path: { position_id: id } } }),
  )
}

export async function getJob(id: string): Promise<Job> {
  return unwrap(await client.GET('/api/evaluations/{job_id}', { params: { path: { job_id: id } } }))
}

export async function retryJob(id: string) {
  return unwrap(
    await client.POST('/api/evaluations/{job_id}/retry', { params: { path: { job_id: id } } }),
  )
}

export async function reevaluate(id: string) {
  return unwrap(
    await client.POST('/api/positions/{position_id}/evaluations', {
      params: { path: { position_id: id } },
    }),
  )
}

export async function patchTracking(id: string, body: TrackingPatch): Promise<PositionSummary> {
  return unwrap(
    await client.PATCH('/api/positions/{position_id}/tracking', {
      params: { path: { position_id: id } },
      body,
    }),
  )
}

export async function saveCorrection(id: string, body: CorrectionCreate) {
  return unwrap(
    await client.POST('/api/positions/{position_id}/corrections', {
      params: { path: { position_id: id } },
      body,
    }),
  )
}

export async function deletePosition(id: string): Promise<void> {
  const response = await client.DELETE('/api/positions/{position_id}', {
    params: { path: { position_id: id } },
  })
  if (!response.response.ok) {
    const error = response.error as APIError | undefined
    throw new Error(error?.message ?? '删除失败。')
  }
}

export async function archivePosition(id: string) {
  return unwrap(
    await client.POST('/api/positions/{position_id}/archive', {
      params: { path: { position_id: id } },
    }),
  )
}
export async function restorePosition(
  id: string,
  restore_to?: 'saved' | 'applied' | 'interviewing' | 'offered' | 'rejected',
) {
  return unwrap(
    await client.POST('/api/positions/{position_id}/restore', {
      params: { path: { position_id: id } },
      body: { restore_to },
    }),
  )
}
