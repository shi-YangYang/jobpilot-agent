<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, onMounted, reactive, ref } from 'vue'

import {
  automationApi,
  type AutomationSettings,
  type MessageTemplate,
  type SearchTask,
} from '../api/automation'
import { useDesktop } from '../desktop'

const loading = ref(true)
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
  if (!tasks.value.some((task) => task.enabled)) values.push('已启用搜索任务')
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

async function load() {
  loading.value = true
  try {
    const [settingsResult, taskResult, templateResult, statusResult] = await Promise.all([
      automationApi.settings(),
      automationApi.tasks(),
      automationApi.templates(),
      automationApi.connectorStatus(),
    ])
    fillSettings(settingsResult)
    tasks.value = taskResult
    templates.value = templateResult
    connectorStatus.value = statusResult
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '自动化设置加载失败。')
  } finally {
    loading.value = false
  }
}

async function saveSettings() {
  try {
    fillSettings(await automationApi.saveSettings({ ...form }))
    ElMessage.success('自动化策略已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败。')
  }
}

async function addTask() {
  try {
    const created = await automationApi.createTask({
      name: taskDraft.name,
      keywords: taskDraft.keywords
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      city: taskDraft.city || null,
      salary_min: taskDraft.salary_min,
      salary_max: taskDraft.salary_max,
      experience: taskDraft.experience || null,
      education: taskDraft.education || null,
      excluded_companies: taskDraft.excluded_companies
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      enabled: true,
    })
    tasks.value.push(created)
    taskDraft.name = ''
    ElMessage.success('搜索任务已创建')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '创建失败。')
  }
}

async function toggleTask(task: SearchTask) {
  const updated = await automationApi.updateTask(task.id, {
    name: task.name,
    keywords: task.keywords,
    city: task.city,
    salary_min: task.salary_min,
    salary_max: task.salary_max,
    experience: task.experience,
    education: task.education,
    excluded_companies: task.excluded_companies,
    enabled: !task.enabled,
  })
  Object.assign(task, updated)
}

function splitList(value: string) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

async function saveTask(task: SearchTask) {
  const updated = await automationApi.updateTask(task.id, {
    name: task.name,
    keywords: task.keywords,
    city: task.city,
    salary_min: task.salary_min,
    salary_max: task.salary_max,
    experience: task.experience,
    education: task.education,
    excluded_companies: task.excluded_companies,
    enabled: task.enabled,
  })
  Object.assign(task, updated)
  ElMessage.success('搜索任务已保存')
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

async function toggleConnector() {
  try {
    fillSettings(await automationApi.connector(!settings.value?.enabled))
    ElMessage.success(settings.value?.enabled ? 'BOSS Connector 已启用' : 'BOSS Connector 已停用')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '启用门禁未通过。')
  }
}

async function emergencyStop() {
  await ElMessageBox.confirm('这会立即阻止新浏览器动作并取消待执行消息。', '确认紧急停止', {
    type: 'warning',
    confirmButtonText: '立即停止',
  })
  if (desktop.available) {
    await desktop.emergencyStop()
    fillSettings(await automationApi.settings())
  } else {
    fillSettings(await automationApi.emergencyStop())
  }
  ElMessage.warning('自动化已紧急停止')
}

async function runNow(task: SearchTask) {
  await automationApi.createRun(task.id)
  ElMessage.success('已创建立即运行批次')
}

async function loadAutostart() {
  autostart.value = (await desktop.getAutostart()) ?? false
}

async function setAutostart(value: string | number | boolean) {
  autostart.value = Boolean(value)
  await desktop.setAutostart(autostart.value)
}

onMounted(() => {
  void load()
  if (desktop.available) void loadAutostart()
})
</script>

<template>
  <section v-loading="loading" class="page-stack">
    <header class="page-heading">
      <div>
        <p class="eyebrow">CONTROLLED AUTOMATION</p>
        <h1>受控求职自动化</h1>
        <p>规则内执行，薪资、面试、Offer、拒绝和个人资料始终由你确认。</p>
      </div>
      <div class="button-row">
        <el-button type="danger" plain @click="emergencyStop">紧急停止</el-button>
        <el-button :type="settings?.enabled ? 'warning' : 'primary'" @click="toggleConnector">
          {{ settings?.enabled ? '停用 Connector' : '启用 Connector' }}
        </el-button>
      </div>
    </header>

    <el-alert
      title="BOSS Connector 是非官方实验性自动化"
      description="可能受平台条款、账号限制、验证码、风控和页面变化影响。系统不会绕过任何控制；出现歧义会立即暂停。"
      type="warning"
      :closable="false"
      show-icon
    />

    <el-card>
      <template #header><strong>启用门禁</strong></template>
      <div class="status-grid">
        <div>
          <span>当前状态</span><b>{{ settings?.enabled ? '运行许可已开启' : '默认关闭' }}</b>
        </div>
        <div>
          <span>兼容版本</span><b>{{ connectorStatus.version ?? '未检测' }}</b>
        </div>
        <div>
          <span>最近成功</span><b>{{ connectorStatus.last_success_at ?? '暂无' }}</b>
        </div>
        <div>
          <span>缺少配置</span><b>{{ missing.length ? missing.join('、') : '无' }}</b>
        </div>
      </div>
    </el-card>

    <el-card>
      <template #header><strong>风险与策略</strong></template>
      <el-form label-position="top" class="settings-grid">
        <el-form-item class="wide" label="风险确认">
          <el-checkbox v-model="form.risk_acknowledged">
            我理解非官方自动化、平台账号限制和本地敏感数据处理风险
          </el-checkbox>
        </el-form-item>
        <el-form-item label="本地时区"><el-input v-model="form.timezone" /></el-form-item>
        <el-form-item label="运行开始"
          ><el-time-select v-model="form.window_start" start="00:00" step="00:30" end="23:30"
        /></el-form-item>
        <el-form-item label="运行结束"
          ><el-time-select v-model="form.window_end" start="00:00" step="00:30" end="23:30"
        /></el-form-item>
        <el-form-item label="最低匹配分"
          ><el-input-number v-model="form.minimum_score" :min="75" :max="100"
        /></el-form-item>
        <el-form-item label="最低证据覆盖率"
          ><el-input-number v-model="form.minimum_coverage" :min="0.6" :max="1" :step="0.01"
        /></el-form-item>
        <el-form-item label="每日评估上限"
          ><el-input-number v-model="form.daily_evaluation_limit" :min="1" :max="50"
        /></el-form-item>
        <el-form-item label="每日联系上限"
          ><el-input-number v-model="form.daily_contact_limit" :min="1" :max="20"
        /></el-form-item>
        <el-form-item label="每日 Provider 请求上限"
          ><el-input-number v-model="form.daily_provider_request_limit" :min="1"
        /></el-form-item>
        <el-form-item label="每日 Token 上限"
          ><el-input-number v-model="form.daily_token_limit" :min="1" :step="1000"
        /></el-form-item>
        <el-form-item label="每日费用上限（USD）"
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
        /></el-form-item>
      </el-form>
      <el-button type="primary" @click="saveSettings">保存策略</el-button>
    </el-card>

    <div class="two-column">
      <el-card>
        <template #header><strong>搜索任务</strong></template>
        <el-form label-position="top">
          <el-form-item label="任务名"
            ><el-input v-model="taskDraft.name" placeholder="上海后端岗位"
          /></el-form-item>
          <el-form-item label="关键词"
            ><el-input v-model="taskDraft.keywords" placeholder="后端, Python"
          /></el-form-item>
          <el-form-item label="城市"
            ><el-input v-model="taskDraft.city" placeholder="上海"
          /></el-form-item>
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
          /></el-form-item>
          <el-button type="primary" :disabled="!taskDraft.name" @click="addTask"
            >创建并启用</el-button
          >
        </el-form>
        <div v-for="task in tasks" :key="task.id" class="task-editor">
          <el-input v-model="task.name" aria-label="任务名称" />
          <el-input
            :model-value="task.keywords.join(', ')"
            aria-label="任务关键词"
            @update:model-value="task.keywords = splitList(String($event))"
          />
          <el-input v-model="task.city" aria-label="任务城市" placeholder="不限城市" />
          <el-input-number v-model="task.salary_min" aria-label="最低月薪" :min="0" :step="1000" />
          <el-input-number v-model="task.salary_max" aria-label="最高月薪" :min="0" :step="1000" />
          <el-input v-model="task.experience" aria-label="经验要求" placeholder="不限经验" />
          <el-input v-model="task.education" aria-label="学历要求" placeholder="不限学历" />
          <el-input
            :model-value="task.excluded_companies.join(', ')"
            aria-label="排除公司"
            @update:model-value="task.excluded_companies = splitList(String($event))"
          />
          <div class="button-row">
            <el-button
              size="small"
              :disabled="!task.enabled || !settings?.enabled"
              @click="runNow(task)"
              >立即运行</el-button
            >
            <el-button size="small" @click="saveTask(task)">保存编辑</el-button>
            <el-button size="small" type="danger" plain @click="removeTask(task)"
              >删除任务</el-button
            >
            <el-switch :model-value="task.enabled" @change="toggleTask(task)" />
          </div>
        </div>
      </el-card>

      <el-card>
        <template #header><strong>首条消息模板</strong></template>
        <el-form label-position="top">
          <el-form-item label="模板名"
            ><el-input v-model="templateDraft.name" placeholder="专业简洁版"
          /></el-form-item>
          <el-form-item label="模板正文"
            ><el-input
              v-model="templateDraft.body"
              type="textarea"
              :rows="4"
              placeholder="你好，我关注到贵司的……"
          /></el-form-item>
          <el-form-item label="禁用表达"
            ><el-input v-model="templateDraft.forbidden_terms" placeholder="保证入职, 随时到岗"
          /></el-form-item>
          <el-button
            type="primary"
            :disabled="!templateDraft.name || !templateDraft.body"
            @click="addTemplate"
            >批准并启用</el-button
          >
        </el-form>
        <div v-for="template in templates" :key="template.id" class="list-row">
          <div>
            <b>{{ template.name }}</b
            ><small>v{{ template.version }} · {{ template.kind }}</small>
          </div>
          <el-tag :type="template.approved ? 'success' : 'warning'">{{
            template.approved ? '已批准' : '待批准'
          }}</el-tag>
        </div>
      </el-card>
    </div>

    <el-card>
      <template #header><strong>桌面与 BOSS 工作区</strong></template>
      <div class="status-grid">
        <div>
          <span>桌面服务</span>
          <b>{{ desktop.state.value?.desktopConnected ? '已自动连接' : '连接中或需要恢复' }}</b>
        </div>
        <div>
          <span>BOSS 工作区</span><b>{{ desktop.state.value?.bossWindowState ?? '未打开' }}</b>
        </div>
        <div>
          <span>紧急停止</span
          ><b>{{ desktop.state.value?.emergencyStopped ? '已生效' : '未触发' }}</b>
        </div>
      </div>
      <div v-if="desktop.available" class="button-row desktop-actions">
        <el-button @click="desktop.takeOverBoss">由我接管 BOSS</el-button>
        <el-button type="warning" plain @click="desktop.clearBossSession"
          >退出并清除 BOSS Session</el-button
        >
        <el-switch
          :model-value="autostart"
          active-text="Windows 登录后启动"
          @change="setAutostart"
        />
      </div>
      <p v-else class="muted">
        当前为浏览器故障恢复模式；桌面工作区动作仅在 JobPilot 桌面应用中提供。
      </p>
    </el-card>
  </section>
</template>
