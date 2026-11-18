import createClient from 'openapi-fetch'
import type { components, paths } from './schema'
const client = createClient<paths>({
  baseUrl: import.meta.env.MODE === 'test' ? 'http://localhost' : '',
  fetch: (request) => globalThis.fetch(request),
})
function unwrap<T>(response: { data?: T; error?: unknown }): T {
  if (response.data !== undefined) return response.data
  throw new Error((response.error as { message?: string })?.message ?? '操作失败，请稍后重试。')
}
export type ChatIntent = NonNullable<components['schemas']['ChatWrite']['intent']>
export type Goal = components['schemas']['GoalRead']
export const goalApi = {
  provider: async () => unwrap(await client.GET('/api/config/provider')),
  newConversation: async () => unwrap(await client.POST('/api/goals/conversations')),
  messages: async (id: string) =>
    unwrap(
      await client.GET('/api/goals/{goal_id}/messages', { params: { path: { goal_id: id } } }),
    ),
  send: async (id: string, body: components['schemas']['ChatWrite']) =>
    unwrap(
      await client.POST('/api/goals/{goal_id}/messages', {
        params: { path: { goal_id: id } },
        body,
      }),
    ),
  rename: async (id: string, title: string) =>
    unwrap(
      await client.PATCH('/api/goals/{goal_id}/title', {
        params: { path: { goal_id: id } },
        body: { title },
      }),
    ),
  forget: async (id: string, message: string) =>
    unwrap(
      await client.DELETE('/api/goals/{goal_id}/messages/{message_id}/context', {
        params: { path: { goal_id: id, message_id: message } },
      }),
    ),
  list: async () => unwrap(await client.GET('/api/goals')),
  create: async (text: string) => unwrap(await client.POST('/api/goals', { body: { text } })),
  edit: async (id: string, text: string) =>
    unwrap(
      await client.PUT('/api/goals/{goal_id}', {
        params: { path: { goal_id: id } },
        body: { text },
      }),
    ),
  command: async (id: string, command: 'pause' | 'resume' | 'complete') =>
    unwrap(
      await client.POST('/api/goals/{goal_id}/command', {
        params: { path: { goal_id: id } },
        body: { command },
      }),
    ),
  confirm: async (id: string, version: number) =>
    unwrap(
      await client.POST('/api/goals/{goal_id}/confirm', {
        params: { path: { goal_id: id } },
        body: { version, search_authorized: true, risk_acknowledged: true },
      }),
    ),
  feedback: async (id: string, text: string) =>
    unwrap(
      await client.POST('/api/goals/{goal_id}/feedback', {
        params: { path: { goal_id: id } },
        body: { text },
      }),
    ),
  deleteFeedback: async (id: string, feedbackId: string) =>
    unwrap(
      await client.DELETE('/api/goals/{goal_id}/feedback/{feedback_id}', {
        params: { path: { goal_id: id, feedback_id: feedbackId } },
      }),
    ),
  remove: async (id: string) => {
    const result = await client.DELETE('/api/goals/{goal_id}', {
      params: { path: { goal_id: id } },
    })
    if (result.error) throw new Error('删除失败')
  },
}
