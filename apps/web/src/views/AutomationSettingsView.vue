<script setup lang="ts">
import { labelFor } from '../presentation'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'

import {
  automationApi,
  type AutomationSettings,
  type AutomationRun,
  type Approval,
  type MessageTemplate,
  type SearchTask,
} from '../api/automation'
import { useDesktop } from '../desktop'
import { runDescription, withinAssistantWindow } from '../assistant-status'

const loading = ref(true)
const activeSection = ref('policy')
const startRequested = ref(false)
const originalTasks = ref<Record<string, string>>({})
const isTaskDirty = (task: SearchTask) => originalTasks.value[task.id] !== JSON.stringify(task)
const runs = ref<AutomationRun[]>([])
const approvals = ref<Approval[]>([])
const hasPendingUnknown = computed(() =>
  approvals.value.some(
    (item) => item.kind === 'unknown_action_result' && item.status === 'pending',
  ),
)
const busy = ref(false)
const stopping = ref(false)
const showNewTask = ref(false)
const startNotice = ref('')
const statusError = ref('')
let pollTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let stopVersion = 0
const hasActiveRun = computed(() =>
  runs.value.some((run) => ['planned', 'running'].includes(run.status)),
)
const latestRuns = computed(() => {
  const seen = new Set<string | null>()
  return runs.value.filter((run) => {
    if (seen.has(run.search_task_id)) return false
    seen.add(run.search_task_id)
    return true
  })
})
const hasUnknown = computed(() => latestRuns.value.some((run) => run.status === 'unknown'))
const connectorState = computed(
  () =>
    desktop.state.value?.connectorState ??
    (typeof connectorStatus.value.state === 'string' ? connectorStatus.value.state : 'disabled'),
)
const needsTakeover = computed(
  () =>
    ['challenge', 'paused', 'incompatible', 'login_required'].includes(connectorState.value) ||
    desktop.state.value?.bossWindowState === 'paused',
)
const startBlocked = computed(
  () =>
    busy.value ||
    loading.value ||
    stopping.value ||
    hasActiveRun.value ||
    hasPendingUnknown.value ||
    Boolean(statusError.value),
)
const runLabels: Record<string, string> = {
  running: '正在找岗',
  planned: '已安排',
  completed: '已完成',
  failed: '找岗失败',
  unknown: '结果不确定',
  paused: '已暂停',
  stopped: '已停止',
  cancelled: '已停止',
}
const assistantStatus = computed(() => {
  if (statusError.value) return '状态暂时无法更新'
  if (hasUnknown.value || hasPendingUnknown.value) return '结果不确定'
  if (settings.value?.emergency_stopped || desktop.state.value?.emergencyStopped) return '已停止'
  if (needsTakeover.value) return '需要登录或接管 BOSS'
  if (hasActiveRun.value)
    return runs.value.some((run) => run.status === 'running') ? '正在找岗' : '已安排'
  return latestRuns.value[0]
    ? (runLabels[latestRuns.value[0].status] ?? '状态待核对')
    : '尚未开始找岗'
})
const settings = ref<AutomationSettings | null>(null)
const tasks = ref<SearchTask[]>([])
const templates = ref<MessageTemplate[]>([])
const connectorStatus = ref<Record<string, unknown>>({})
const desktop = useDesktop()
const autostart = ref(false)

const form = reactive({
  risk_acknowledged: false,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
  window_start: '09:00',
  window_end: '18:00',
  minimum_score: 75,
  minimum_coverage: 0.6,
  daily_evaluation_limit: 50,
  daily_contact_limit: 20,
  daily_provider_request_limit: 200,
  daily_token_limit: 1_000_000,
  daily_cost_limit_usd: 10,
  run_page_limit: 5,
  run_job_limit: 50,
  run_action_limit: 20,
  run_duration_seconds: 1800,
})

const taskDraft = reactive({
  name: '',
  keywords: '',
  city: '',
  salary_min: null as number | null,
  salary_max: null as number | null,
  experience: '',
  education: '',
  excluded_companies: '',
})
const templateDraft = reactive({
  name: '',
  body: '',
  tone: '专业简洁',
  forbidden_terms: '',
})

const missing = computed(() => {
  const values: string[] = []
  if (!form.risk_acknowledged) values.push('风险确认')
  if (!form.window_start || !form.window_end) values.push('允许运行时段')
  if (!tasks.value.some((task) => task.enabled) && !splitList(taskDraft.keywords).length)
    values.push('参与找岗的条件')
  if (!templates.value.some((template) => template.enabled && template.approved))
    values.push('已批准首条消息模板')
  if (settings.value && !settings.value.automation_available) values.push('本地加密密钥')
  return values
})

function fillSettings(value: AutomationSettings) {
  settings.value = value
  Object.assign(form, {
    risk_acknowledged: value.risk_acknowledged,
    timezone: value.timezone,
    window_start: value.window_start ?? '',
    window_end: value.window_end ?? '',
    minimum_score: Number(value.minimum_score),
    minimum_coverage: Number(value.minimum_coverage),
    daily_evaluation_limit: value.daily_evaluation_limit,
    daily_contact_limit: value.daily_contact_limit,
    daily_provider_request_limit: value.daily_provider_request_limit,
    daily_token_limit: value.daily_token_limit,
    daily_cost_limit_usd: Number(value.daily_cost_limit_usd),
    run_page_limit: value.run_page_limit,
    run_job_limit: value.run_job_limit,
    run_action_limit: value.run_action_limit,
    run_duration_seconds: value.run_duration_seconds,
  })
}

const loadError = ref('')

async function load() {
  loadError.value = ''
  loading.value = true
  try {
    const [settingsResult, taskResult, templateResult, statusResult, approvalResult] =
      await Promise.all([
        automationApi.settings(),
        automationApi.tasks(),
        automationApi.templates(),
        automationApi.connectorStatus(),
        automationApi.approvals(),
      ])
    fillSettings(settingsResult)
    tasks.value = taskResult
    originalTasks.value = Object.fromEntries(
      taskResult.map((task) => [task.id, JSON.stringify(task)]),
    )
    templates.value = templateResult
    connectorStatus.value = statusResult
    approvals.value = approvalResult
    runs.value = await automationApi.runs()
    statusError.value = ''
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '自动化设置加载失败。'
  } finally {
    loading.value = false
  }
}

async function refreshStatus() {
  try {
    const [currentSettings, currentRuns, currentConnector, currentApprovals] = await Promise.all([
      automationApi.settings(),
      automationApi.runs(),
      automationApi.connectorStatus(),
      automationApi.approvals(),
    ])
    if (disposed) return
    // Status refresh must not overwrite drafts or the user's in-progress policy edits.
    settings.value = currentSettings
    runs.value = currentRuns
    connectorStatus.value = currentConnector
    approvals.value = currentApprovals
    statusError.value = ''
  } catch {
    if (!disposed) statusError.value = '无法获取最新状态，已暂停开始操作。请重新连接后刷新。'
  }
}
async function pollStatus() {
  if (!busy.value) await refreshStatus()
  if (!disposed) pollTimer = setTimeout(() => void pollStatus(), 3000)
}

async function saveSettings() {
  if (busy.value) return
  busy.value = true
  try {
    settings.value = await automationApi.saveSettings({ ...form })
    ElMessage.success('设置已保存；尚未开始找岗')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败。')
  } finally {
    busy.value = false
  }
}

function splitList(value: string) {
  return value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
}
function validateTask(task: {
  keywords: string[]
  salary_min: number | null
  salary_max: number | null
}) {
  if (!task.keywords.some((keyword) => keyword.trim())) throw new Error('请填写找岗关键词。')
  if (task.salary_min != null && task.salary_max != null && task.salary_min > task.salary_max)
    throw new Error('最低月薪不能高于最高月薪。')
}
function taskPayload(task: SearchTask) {
  return {
    name: task.name,
    keywords: [...task.keywords],
    city: task.city,
    salary_min: task.salary_min,
    salary_max: task.salary_max,
    experience: task.experience,
    education: task.education,
    excluded_companies: [...task.excluded_companies],
    enabled: task.enabled,
  }
}
function draftPayload() {
  return {
    name: taskDraft.name || taskDraft.keywords || '求职搜索',
    keywords: splitList(taskDraft.keywords),
    city: taskDraft.city || null,
    salary_min: taskDraft.salary_min,
    salary_max: taskDraft.salary_max,
    experience: taskDraft.experience || null,
    education: taskDraft.education || null,
    excluded_companies: splitList(taskDraft.excluded_companies),
    enabled: true,
  }
}
function hasDraft() {
  return Object.values(taskDraft).some((value) => value !== '' && value !== null)
}
async function persistNewTask() {
  const payload = draftPayload()
  validateTask(payload)
  const created = await automationApi.createTask(payload)
  tasks.value.push(created)
  originalTasks.value[created.id] = JSON.stringify(created)
  Object.assign(taskDraft, {
    name: '',
    keywords: '',
    city: '',
    salary_min: null,
    salary_max: null,
    experience: '',
    education: '',
    excluded_companies: '',
  })
  showNewTask.value = false
}
async function persistTask(task: SearchTask) {
  validateTask(task)
  const updated = await automationApi.updateTask(task.id, taskPayload(task))
  Object.assign(task, updated)
  originalTasks.value[task.id] = JSON.stringify(updated)
}
async function saveTask(task: SearchTask) {
  if (busy.value) return
  busy.value = true
  try {
    await persistTask(task)
    ElMessage.success('找岗条件已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败。')
  } finally {
    busy.value = false
  }
}
async function addTask() {
  if (busy.value) return
  busy.value = true
  try {
    await persistNewTask()
    ElMessage.success('找岗条件已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败。')
  } finally {
    busy.value = false
  }
}
function toggleTask(task: SearchTask) {
  task.enabled = !task.enabled
}

async function removeTask(task: SearchTask) {
  await ElMessageBox.confirm('删除后该任务不会再创建新批次。', '删除搜索任务', {
    type: 'warning',
  })
  await automationApi.deleteTask(task.id)
  tasks.value = tasks.value.filter((item) => item.id !== task.id)
  ElMessage.success('搜索任务已删除')
}

async function addTemplate() {
  try {
    const created = await automationApi.createTemplate({
      kind: 'outreach',
      name: templateDraft.name,
      body: templateDraft.body,
      tone: templateDraft.tone,
      forbidden_terms: templateDraft.forbidden_terms
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      approved: true,
      enabled: true,
    })
    templates.value.push(created)
    templateDraft.name = ''
    templateDraft.body = ''
    ElMessage.success('消息模板已批准')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '创建失败。')
  }
}

async function startAssistant(selectedTask?: SearchTask) {
  if (startBlocked.value) return
  startRequested.value = true
  startNotice.value = ''
  if (missing.value.length) return
  if (!desktop.available) {
    startNotice.value = '请在桌面应用中开始求职助手。'
    return
  }
  busy.value = true
  const version = stopVersion
  const checkStopped = () => {
    if (version !== stopVersion) throw new Error('已紧急停止，本次开始已取消。')
  }
  let createdCount = 0
  let saved = false
  try {
    // Re-check for runs created elsewhere before any save or authorization.
    await refreshStatus()
    if (statusError.value || hasActiveRun.value || hasPendingUnknown.value) return
    const changed = tasks.value.filter(isTaskDirty)
    changed.forEach(validateTask)
    if (hasDraft()) validateTask(draftPayload())
    if (selectedTask && !selectedTask.enabled) throw new Error('请先允许这条条件参与找岗。')
    for (const task of changed) await persistTask(task)
    if (hasDraft()) await persistNewTask()
    settings.value = await automationApi.saveSettings({ ...form })
    saved = true
    checkStopped()
    if (!withinAssistantWindow(form.timezone, form.window_start, form.window_end)) {
      startNotice.value = `设置已保存，尚未开始；请在 ${form.window_start}–${form.window_end}（${form.timezone}）内再次开始。`
      return
    }
    if (!settings.value.enabled || settings.value.emergency_stopped) {
      settings.value = await automationApi.connector(true)
      if (version !== stopVersion) {
        settings.value = await automationApi.emergencyStop()
        checkStopped()
      }
    }
    const selected = selectedTask ? [selectedTask] : tasks.value.filter((task) => task.enabled)
    for (const task of selected) {
      checkStopped()
      await automationApi.createRun(task.id)
      createdCount += 1
    }
    startNotice.value = `已安排 ${createdCount} 条找岗条件。`
    if (connectorState.value !== 'ready') await desktop.openBoss()
  } catch (error) {
    const message = error instanceof Error ? error.message : '请检查设置后重试。'
    startNotice.value = createdCount
      ? `已安排 ${createdCount} 条条件，其余未开始：${message}`
      : `${settings.value?.enabled ? '助手已获授权，' : ''}${saved ? '设置已保存，' : ''}未创建运行：${message}`
  } finally {
    await refreshStatus()
    busy.value = false
  }
}
function fixMissing(value: string) {
  activeSection.value = value.includes('模板') ? 'templates' : 'policy'
  document
    .getElementById(value.includes('条件') ? 'search-tasks' : 'assistant-policy')
    ?.scrollIntoView({ behavior: 'smooth' })
}

async function emergencyStop() {
  if (stopping.value) return
  stopVersion += 1
  stopping.value = true
  try {
    if (desktop.available) await desktop.emergencyStop()
    else settings.value = await automationApi.emergencyStop()
    startNotice.value = '已紧急停止。'
    await refreshStatus()
    ElMessage.warning('自动化已紧急停止')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '停止未成功，请接管 BOSS。')
  } finally {
    stopping.value = false
  }
}

async function loadAutostart() {
  autostart.value = (await desktop.getAutostart()) ?? false
}

async function setAutostart(value: string | number | boolean) {
  autostart.value = Boolean(value)
  await desktop.setAutostart(autostart.value)
}

onMounted(() => {
  void load().then(() => {
    if (!disposed) pollTimer = setTimeout(() => void pollStatus(), 3000)
  })
  if (desktop.available) void loadAutostart()
})
onUnmounted(() => {
  disposed = true
  clearTimeout(pollTimer)
})
</script>

<template>
  <section v-loading="loading" class="page-stack">
    <header class="page-heading">
      <div>
        <h1>设置</h1>
      </div>
      <div class="button-row">
        <el-button
          v-if="
            busy ||
            settings?.enabled ||
            runs.some((run) => ['planned', 'running'].includes(run.status))
          "
          type="danger"
          plain
          :loading="stopping"
          @click="emergencyStop"
          >紧急停止</el-button
        >
        <el-button
          type="primary"
          :loading="busy"
          :disabled="startBlocked"
          @click="startAssistant()"
        >
          开始求职助手
        </el-button>
      </div>
    </header>
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon
      ><el-button text type="primary" @click="load">重新加载</el-button></el-alert
    >

    <el-alert
      v-if="startRequested && missing.length"
      title="开始前还需完成"
      type="warning"
      :closable="false"
    >
      <el-button v-for="value in missing" :key="value" text @click="fixMissing(value)"
        >{{ value }} →</el-button
      >
    </el-alert>
    <p class="subtle">开始时会保存当前条件与设置；“参与找岗”决定本次使用哪些条件。</p>
    <el-alert v-if="startNotice" :title="startNotice" type="info" :closable="false" />
    <div class="card" aria-label="求职助手状态" aria-live="polite">
      <div class="toolbar">
        <strong>{{ assistantStatus }}</strong>
        <el-button
          v-if="
            desktop.available &&
            (connectorState !== 'ready' || hasUnknown || hasPendingUnknown || needsTakeover)
          "
          @click="desktop.openBoss"
          >登录或接管 BOSS</el-button
        >
        <el-button v-if="statusError" @click="refreshStatus">刷新状态</el-button>
      </div>
      <p v-if="statusError">{{ statusError }}</p>
      <p v-if="needsTakeover">请在 BOSS 窗口处理登录、验证或人工接管后，再核对运行状态。</p>
      <p v-if="hasUnknown || hasPendingUnknown">
        结果不确定时不会自动重试；请先接管核对，勿重复发送。
      </p>
      <p v-if="hasPendingUnknown">
        <a href="/automation/conversations?tab=approvals">核对不确定结果 →</a>
      </p>
      <p v-else-if="hasUnknown" class="subtle">
        没有待处理的结果核对。原动作保持不确定；再次开始只创建新的找岗任务。
      </p>
      <div v-for="run in latestRuns" :key="run.id" class="list-row">
        <div>
          <b
            >{{ tasks.find((task) => task.id === run.search_task_id)?.name || '找岗任务' }} ·
            {{ runLabels[run.status] || '状态待核对' }}</b
          >
          <p>{{ runDescription(run) }}</p>
          <details v-if="run.stop_reason">
            <summary>停止详情</summary>
            {{ run.stop_reason }}
          </details>
        </div>
      </div>
      <details>
        <summary>授权详情</summary>
        {{ settings?.enabled ? '已允许按保存的规则运行' : '尚未授权' }}
      </details>
    </div>
    <el-tabs v-model="activeSection" class="settings-tabs">
      <el-tab-pane label="求职助手" name="policy">
        <el-card id="search-tasks">
          <template #header
            ><div class="toolbar">
              <strong>找岗条件</strong
              ><el-button
                v-if="tasks.length && !showNewTask"
                :disabled="busy"
                @click="showNewTask = true"
                >添加条件</el-button
              >
            </div></template
          >
          <el-form
            v-if="!tasks.length || showNewTask"
            :disabled="busy"
            label-position="top"
            class="settings-grid"
          >
            <el-form-item label="关键词"
              ><el-input v-model="taskDraft.keywords" placeholder="后端, Python"
            /></el-form-item>
            <el-form-item label="城市"
              ><el-input v-model="taskDraft.city" placeholder="上海"
            /></el-form-item>
            <el-collapse class="wide"
              ><el-collapse-item title="可选筛选" name="filters"
                ><div class="settings-grid">
                  <el-form-item label="最低月薪（元）"
                    ><el-input-number v-model="taskDraft.salary_min" :min="0" :step="1000"
                  /></el-form-item>
                  <el-form-item label="最高月薪（元）"
                    ><el-input-number v-model="taskDraft.salary_max" :min="0" :step="1000"
                  /></el-form-item>
                  <el-form-item label="经验要求"
                    ><el-input v-model="taskDraft.experience" placeholder="例如：3-5年"
                  /></el-form-item>
                  <el-form-item label="学历要求"
                    ><el-input v-model="taskDraft.education" placeholder="例如：本科"
                  /></el-form-item>
                  <el-form-item label="排除公司"
                    ><el-input v-model="taskDraft.excluded_companies" placeholder="公司 A, 公司 B"
                  /></el-form-item></div></el-collapse-item
            ></el-collapse>
            <div class="wide">
              <el-button :disabled="!taskDraft.keywords || busy" @click="addTask"
                >保存找岗条件</el-button
              >
            </div>
          </el-form>
          <el-form v-for="task in tasks" :key="task.id" :disabled="busy" class="task-editor">
            <strong>{{ task.name }}</strong>
            <p>{{ task.keywords.join('、') }} · {{ task.city || '不限城市' }}</p>
            <el-collapse
              ><el-collapse-item title="编辑条件" name="edit">
                <el-input v-model="task.name" aria-label="任务名称" />
                <el-input
                  :model-value="task.keywords.join(', ')"
                  aria-label="任务关键词"
                  @update:model-value="task.keywords = splitList(String($event))"
                />
                <el-input v-model="task.city" aria-label="任务城市" placeholder="不限城市" />
                <el-input-number
                  v-model="task.salary_min"
                  aria-label="最低月薪"
                  :min="0"
                  :step="1000"
                />
                <el-input-number
                  v-model="task.salary_max"
                  aria-label="最高月薪"
                  :min="0"
                  :step="1000"
                />
                <el-input v-model="task.experience" aria-label="经验要求" placeholder="不限经验" />
                <el-input v-model="task.education" aria-label="学历要求" placeholder="不限学历" />
                <el-input
                  :model-value="task.excluded_companies.join(', ')"
                  aria-label="排除公司"
                  @update:model-value="task.excluded_companies = splitList(String($event))"
                />
                <el-button :disabled="!isTaskDirty(task)" size="small" @click="saveTask(task)"
                  >保存编辑</el-button
                ></el-collapse-item
              ></el-collapse
            >
            <div class="button-row">
              <el-button
                size="small"
                :disabled="!task.enabled || startBlocked"
                @click="startAssistant(task)"
                >仅运行此条件</el-button
              >

              <el-button size="small" type="danger" text @click="removeTask(task)"
                >删除任务</el-button
              >
              <el-switch
                aria-label="参与找岗"
                active-text="参与找岗"
                :model-value="task.enabled"
                @change="toggleTask(task)"
              />
            </div>
          </el-form>
        </el-card>
        <el-card id="assistant-policy">
          <template #header><strong>运行安排</strong></template>
          <el-form :disabled="busy" label-position="top" class="settings-grid">
            <el-form-item
              v-if="startRequested && !settings?.risk_acknowledged"
              class="wide"
              label="首次授权确认"
            >
              <el-checkbox v-model="form.risk_acknowledged">
                我理解非官方自动化可能触发账号限制或风控；薪资、面试、Offer、拒绝及个人资料需逐次确认
              </el-checkbox>
            </el-form-item>
            <h3 class="settings-section-heading">运行时段</h3>

            <el-form-item label="运行开始"
              ><el-time-select v-model="form.window_start" start="00:00" step="00:30" end="23:30"
            /></el-form-item>
            <el-form-item label="运行结束"
              ><el-time-select v-model="form.window_end" start="00:00" step="00:30" end="23:30"
            /></el-form-item>
            <el-form-item label="每日联系上限"
              ><el-input-number v-model="form.daily_contact_limit" :min="1" :max="20"
            /></el-form-item>
            <el-collapse class="wide settings-limits"
              ><el-collapse-item title="高级设置" name="limits"
                ><div class="settings-grid">
                  <el-form-item label="本地时区"><el-input v-model="form.timezone" /></el-form-item>
                  <h3 class="settings-section-heading">匹配要求</h3>
                  <el-form-item label="最低匹配分"
                    ><el-input-number v-model="form.minimum_score" :min="75" :max="100"
                  /></el-form-item>
                  <el-form-item label="最低证据覆盖率"
                    ><el-input-number
                      v-model="form.minimum_coverage"
                      :min="0.6"
                      :max="1"
                      :step="0.01"
                  /></el-form-item>
                  <h3 class="settings-section-heading">每日额度</h3>
                  <el-form-item label="每日评估上限"
                    ><el-input-number v-model="form.daily_evaluation_limit" :min="1" :max="50"
                  /></el-form-item>
                  <el-form-item label="每日模型请求上限"
                    ><el-input-number v-model="form.daily_provider_request_limit" :min="1"
                  /></el-form-item>
                  <el-form-item label="每日模型用量上限（Token）"
                    ><el-input-number v-model="form.daily_token_limit" :min="1" :step="1000"
                  /></el-form-item>
                  <el-form-item label="每日费用上限（美元）"
                    ><el-input-number v-model="form.daily_cost_limit_usd" :min="0" :step="0.1"
                  /></el-form-item>
                  <el-form-item label="单批页面上限"
                    ><el-input-number v-model="form.run_page_limit" :min="1"
                  /></el-form-item>
                  <el-form-item label="单批岗位上限"
                    ><el-input-number v-model="form.run_job_limit" :min="1"
                  /></el-form-item>
                  <el-form-item label="单批动作上限"
                    ><el-input-number v-model="form.run_action_limit" :min="1"
                  /></el-form-item>
                  <el-form-item label="单批时长上限（秒）"
                    ><el-input-number v-model="form.run_duration_seconds" :min="60" :step="60"
                  /></el-form-item></div></el-collapse-item
            ></el-collapse>
          </el-form>
          <el-button :disabled="busy" @click="saveSettings">仅保存设置</el-button>
        </el-card>
      </el-tab-pane>
      <el-tab-pane label="消息模板" name="templates">
        <el-card>
          <template #header><strong>首条消息模板</strong></template>
          <el-form :disabled="busy" label-position="top" class="settings-grid">
            <el-form-item label="模板名"
              ><el-input v-model="templateDraft.name" placeholder="专业简洁版"
            /></el-form-item>
            <el-form-item label="模板正文" class="wide"
              ><el-input
                v-model="templateDraft.body"
                type="textarea"
                :rows="4"
                placeholder="你好，我关注到贵司的……"
            /></el-form-item>
            <el-form-item label="禁用表达"
              ><el-input v-model="templateDraft.forbidden_terms" placeholder="保证入职, 随时到岗"
            /></el-form-item>
            <div class="wide">
              <el-button
                type="primary"
                :disabled="!templateDraft.name || !templateDraft.body"
                @click="addTemplate"
                >批准并启用</el-button
              >
            </div>
          </el-form>
          <div v-for="template in templates" :key="template.id" class="list-row">
            <div>
              <b>{{ template.name }}</b
              ><small>{{ labelFor(template.kind) }}</small>
            </div>
            <el-tag :type="template.approved ? 'success' : 'warning'">{{
              template.approved ? '已批准' : '待批准'
            }}</el-tag>
          </div>
        </el-card>
      </el-tab-pane>
      <el-tab-pane label="通用设置" name="desktop">
        <el-card>
          <template #header><strong>桌面与 BOSS 工作区</strong></template>
          <div v-if="desktop.available" class="button-row desktop-actions">
            <el-button @click="desktop.takeOverBoss">由我接管 BOSS</el-button>
            <el-button type="warning" plain @click="desktop.clearBossSession"
              >退出 BOSS 并清除登录状态</el-button
            >
            <el-switch
              :model-value="autostart"
              active-text="登录电脑后启动"
              @change="setAutostart"
            />
          </div>
          <p v-else class="muted">请在 JobPilot 桌面应用中管理 BOSS 工作区。</p>
        </el-card>
      </el-tab-pane>
    </el-tabs>
  </section>
</template>
