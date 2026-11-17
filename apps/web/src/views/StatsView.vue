<script setup lang="ts">
import { labelFor } from '../presentation'
import { onMounted, ref } from 'vue'

import { automationApi, type MessageTemplate, type SearchTask, type Stats } from '../api/automation'

const metricLabels: Record<string, string> = {
  discovered: '发现岗位',
  evaluated: '完成评估',
  recommended: '建议联系',
  contacted: '首次联系',
  replies: '招聘者回复',
  effective_replies: '有效回复',
  applications: '已投递',
  interviews: '已约面',
  outcomes: '已获 Offer',
}
const metricDefinitions: Record<string, string> = {
  discovered: '期间内首次发现的去重岗位数',
  evaluated: '期间内成功完成的评估次数',
  recommended: '期间内成功评估中建议联系的次数',
  contacted: '平台已确认发送成功的首次联系次数',
  replies: '已同步的招聘者消息数',
  effective_replies: '当前按已同步招聘者回复计数',
  interviews: '期间内新建的面试及变更日程数',
  outcomes: '期间内进入 Offer、待入职或已入职状态的岗位数',
}
const expanded = ref(false)
const stats = ref<Stats | null>(null)
const tasks = ref<SearchTask[]>([])
const templates = ref<MessageTemplate[]>([])
const days = ref(30)
const searchTaskId = ref('')
const templateId = ref('')

async function loadStats() {
  stats.value = await automationApi.stats(days.value, searchTaskId.value, templateId.value)
}

onMounted(async () => {
  ;[tasks.value, templates.value] = await Promise.all([
    automationApi.tasks(),
    automationApi.templates(),
  ])
  await loadStats()
})
</script>

<template>
  <section class="page-stack">
    <el-card>
      <el-form inline>
        <el-form-item label="周期">
          <el-select v-model="days" style="width: 120px" @change="loadStats"
            ><el-option label="7 天" :value="7" /><el-option label="30 天" :value="30" /><el-option
              label="90 天"
              :value="90"
          /></el-select>
        </el-form-item>
        <el-form-item v-if="expanded" label="搜索任务">
          <el-select v-model="searchTaskId" clearable style="width: 220px" @change="loadStats"
            ><el-option v-for="task in tasks" :key="task.id" :label="task.name" :value="task.id"
          /></el-select>
        </el-form-item>
        <el-form-item v-if="expanded" label="模板">
          <el-select v-model="templateId" clearable style="width: 220px" @change="loadStats"
            ><el-option
              v-for="template in templates"
              :key="template.id"
              :label="template.name"
              :value="template.id"
          /></el-select>
        </el-form-item>
      </el-form>
    </el-card>
    <div v-if="stats" class="metric-grid stats-metrics">
      <el-card
        v-for="key in Object.keys(stats.metrics).filter(
          (key) => expanded || ['applications', 'interviews', 'outcomes'].includes(key),
        )"
        :key="key"
        ><el-tooltip
          :content="stats.definitions[key] ?? metricDefinitions[key]"
          placement="top"
          :trigger="['hover', 'focus']"
          ><small tabindex="0">{{ metricLabels[key] ?? labelFor(key) }}</small></el-tooltip
        ><strong>{{ stats.metrics[key] }}</strong></el-card
      >
    </div>
    <el-button text @click="expanded = !expanded">{{
      expanded ? '收起细分数据' : '查看细分数据'
    }}</el-button>
    <el-card v-if="expanded && stats?.suggestions.length"
      ><template #header><strong>可选建议</strong></template>
      <p v-for="suggestion in stats.suggestions" :key="suggestion">{{ suggestion }}</p>
      <el-alert title="只有你确认后策略才会变化" type="info" :closable="false"
    /></el-card>
  </section>
</template>
