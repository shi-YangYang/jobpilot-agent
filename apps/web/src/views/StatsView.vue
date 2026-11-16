<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { automationApi, type MessageTemplate, type SearchTask, type Stats } from '../api/automation'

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
    <header class="page-heading">
      <div>
        <p class="eyebrow">INSIGHTS</p>
        <h1>统计与建议</h1>
        <p>建议不会自动修改模板、门槛、搜索范围、预算或用户画像。</p>
      </div>
    </header>
    <el-card>
      <el-form inline>
        <el-form-item label="周期">
          <el-select v-model="days" style="width: 120px" @change="loadStats"
            ><el-option label="7 天" :value="7" /><el-option label="30 天" :value="30" /><el-option
              label="90 天"
              :value="90"
          /></el-select>
        </el-form-item>
        <el-form-item label="搜索任务">
          <el-select v-model="searchTaskId" clearable style="width: 220px" @change="loadStats"
            ><el-option v-for="task in tasks" :key="task.id" :label="task.name" :value="task.id"
          /></el-select>
        </el-form-item>
        <el-form-item label="模板">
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
    <div v-if="stats" class="metric-grid">
      <el-card v-for="(value, key) in stats.metrics" :key="key"
        ><small>{{ stats.definitions[key] ?? key }}</small
        ><strong>{{ value }}</strong></el-card
      >
    </div>
    <el-card v-if="stats?.suggestions.length"
      ><template #header><strong>可选建议</strong></template>
      <p v-for="suggestion in stats.suggestions" :key="suggestion">{{ suggestion }}</p>
      <el-alert title="只有你确认后策略才会变化" type="info" :closable="false"
    /></el-card>
  </section>
</template>
