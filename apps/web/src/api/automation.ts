export interface AutomationSettings {
  id: string
  risk_acknowledged: boolean
  risk_ack_at: string | null
  risk_ack_version: string | null
  enabled: boolean
  emergency_stopped: boolean
  timezone: string
  window_start: string | null
  window_end: string | null
  minimum_score: number
  minimum_coverage: number
  daily_evaluation_limit: number
  daily_contact_limit: number
  daily_provider_request_limit: number
  daily_token_limit: number
  daily_cost_limit_usd: number
  run_page_limit: number
  run_job_limit: number
  run_action_limit: number
  run_duration_seconds: number
  policy_version: number
  automation_available: boolean
  configured: boolean
  created_at: string
  updated_at: string
}

export interface SearchTask {
  id: string
  name: string
  keywords: string[]
  city: string | null
  salary_min: number | null
  salary_max: number | null
  experience: string | null
  education: string | null
  excluded_companies: string[]
  enabled: boolean
  version: number
  last_run_at: string | null
  created_at: string
  updated_at: string
}

export interface AutomationRun {
  id: string
  search_task_id: string | null
  status: string
  stop_reason: string | null
  created_at: string
}

export interface MessageTemplate {
  id: string
  kind: 'outreach' | 'follow_up' | 'low_risk_reply'
  name: string
  body: string
  tone: string
  forbidden_terms: string[]
  approved: boolean
  approved_at: string | null
  enabled: boolean
  version: number
  created_at: string
  updated_at: string
}

export interface PipelineItem {
  id: string
  title: string | null
  company: string | null
  application_status: string
  latest_score: number | null
  recommendation: string | null
  updated_at: string
}

export interface ConversationMessage {
  id: string
  sender: string
  direction: string
  platform_time: string
  body: string | null
  decryptable: boolean
  intent: string | null
  status: string
}

export interface Conversation {
  id: string
  position_id: string
  platform: string
  status: string
  follow_up_sent_at: string | null
  messages: ConversationMessage[]
  created_at: string
  updated_at: string
}

export interface Approval {
  id: string
  kind: string
  source: string
  position_id: string | null
  related_action_id: string | null
  summary: string | null
  status: string
  decision_at: string | null
  created_at: string
}

export interface CalendarEvent {
  id: string
  position_id: string | null
  kind: string
  status: string
  start_at: string | null
  end_at: string | null
  timezone: string
  details: Record<string, unknown> | null
  supersedes_id: string | null
  conflict: boolean
  created_at: string
  updated_at: string
}

export interface CalendarAgendaItem {
  id: string
  position_id: string | null
  kind: string
  status: string
  start_at: string | null
  end_at: string | null
  timezone: string
  details: Record<string, unknown> | null
  source: 'calendar' | 'follow_up' | 'user_task'
  conflict: boolean
}

export interface TimelineEvent {
  id: string
  type: string
  status: string
  occurred_at: string
  safe_summary: string
  evaluation_job_id: string | null
  template_id: string | null
  template_version: number | null
  actual_content: string | null
  fact_sources: string[]
  policy_snapshot: Record<string, unknown> | null
  result_code: string | null
}

export interface JobNotification {
  id: string
  position_id: string | null
  type: string
  safe_summary: string
  target_url: string | null
  read_at: string | null
  processed_at: string | null
  displayed_at: string | null
  created_at: string
}

export interface Stats {
  period_start: string
  period_end: string
  metrics: Record<string, number>
  definitions: Record<string, string>
  suggestions: string[]
}

interface APIError {
  message?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = import.meta.env.MODE === 'test' ? 'http://localhost' : ''
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as APIError
    throw new Error(error.message ?? '请求失败，请稍后重试。')
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const automationApi = {
  settings: () => request<AutomationSettings>('/api/automation/settings'),
  saveSettings: (
    body: Omit<
      AutomationSettings,
      | 'id'
      | 'risk_ack_at'
      | 'risk_ack_version'
      | 'enabled'
      | 'emergency_stopped'
      | 'policy_version'
      | 'automation_available'
      | 'configured'
      | 'created_at'
      | 'updated_at'
    >,
  ) =>
    request<AutomationSettings>('/api/automation/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  connector: (enabled: boolean) =>
    request<AutomationSettings>('/api/automation/settings/connector', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  emergencyStop: () =>
    request<AutomationSettings>('/api/automation/emergency-stop', {
      method: 'POST',
      body: JSON.stringify({ stopped: true }),
    }),
  tasks: () => request<SearchTask[]>('/api/automation/search-tasks'),
  createTask: (
    body: Omit<SearchTask, 'id' | 'version' | 'last_run_at' | 'created_at' | 'updated_at'>,
  ) =>
    request<SearchTask>('/api/automation/search-tasks', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateTask: (
    id: string,
    body: Omit<SearchTask, 'id' | 'version' | 'last_run_at' | 'created_at' | 'updated_at'>,
  ) =>
    request<SearchTask>(`/api/automation/search-tasks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  deleteTask: (id: string) =>
    request<void>(`/api/automation/search-tasks/${id}`, { method: 'DELETE' }),
  templates: () => request<MessageTemplate[]>('/api/automation/templates'),
  createTemplate: (
    body: Omit<MessageTemplate, 'id' | 'approved_at' | 'version' | 'created_at' | 'updated_at'>,
  ) =>
    request<MessageTemplate>('/api/automation/templates', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  runs: () => request<AutomationRun[]>('/api/automation/runs'),
  createRun: (searchTaskId: string) =>
    request('/api/automation/runs', {
      method: 'POST',
      body: JSON.stringify({ search_task_id: searchTaskId, kind: 'immediate' }),
    }),
  pairingCode: () =>
    request<{ code: string; expires_at: string }>('/api/companion/pairing/code', {
      method: 'POST',
    }),
  pipeline: (query = '', status = '') =>
    request<PipelineItem[]>(
      `/api/automation/pipeline?query=${encodeURIComponent(query)}&application_status=${encodeURIComponent(status)}`,
    ),
  conversations: (query = '') =>
    request<Conversation[]>(`/api/automation/conversations?query=${encodeURIComponent(query)}`),
  deletePositionMessages: (positionId: string) =>
    request<void>(`/api/automation/conversations/position/${positionId}`, { method: 'DELETE' }),
  deleteMessage: (conversationId: string, messageId: string) =>
    request<void>(`/api/automation/conversations/${conversationId}/messages/${messageId}`, {
      method: 'DELETE',
    }),
  deleteAllMessages: () => request<void>('/api/automation/conversations', { method: 'DELETE' }),
  requestAttachmentApproval: (
    conversationId: string,
    body: { file_path: string; file_version: string; recipient_reference: string },
  ) =>
    request<Approval>(`/api/automation/conversations/${conversationId}/attachment-approval`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  approvals: () => request<Approval[]>('/api/automation/approvals'),
  decideApproval: (id: string, decision: 'approved' | 'rejected') =>
    request<Approval>(`/api/automation/approvals/${id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  calendar: () => request<CalendarEvent[]>('/api/automation/calendar'),
  calendarAgenda: () => request<CalendarAgendaItem[]>('/api/automation/calendar/agenda'),
  confirmCalendar: (id: string) =>
    request<CalendarEvent>(`/api/automation/calendar/${id}/confirm`, { method: 'POST' }),
  notifications: () => request<JobNotification[]>('/api/automation/notifications'),
  readNotification: (id: string) =>
    request<JobNotification>(`/api/automation/notifications/${id}/read`, { method: 'POST' }),
  processNotification: (id: string) =>
    request<JobNotification>(`/api/automation/notifications/${id}/processed`, { method: 'POST' }),
  stats: (days = 30, searchTaskId = '', templateId = '') => {
    const params = new URLSearchParams({ days: String(days) })
    if (searchTaskId) params.set('search_task_id', searchTaskId)
    if (templateId) params.set('template_id', templateId)
    return request<Stats>(`/api/automation/stats?${params.toString()}`)
  },
  connectorStatus: () => request<Record<string, unknown>>('/api/automation/connector-status'),
  timeline: (positionId: string) =>
    request<TimelineEvent[]>(`/api/automation/pipeline/${positionId}/timeline`),
}
