<script setup lang="ts">
import { ElMessage } from 'element-plus'
import { ref } from 'vue'

const result = ref('尚未运行只读检查。')

async function openDiagnostics() {
  if (!window.jobpilotDesktop?.openReadOnlyDiagnostics) {
    ElMessage.error('开发者模式未启用。')
    return
  }
  await window.jobpilotDesktop.openReadOnlyDiagnostics()
  result.value = '只读诊断工作区已打开。'
}

async function inspect() {
  if (!window.jobpilotDesktop?.inspectBossReadOnly) {
    ElMessage.error('开发者模式未启用。')
    return
  }
  const value = await window.jobpilotDesktop.inspectBossReadOnly()
  result.value = `页面：${value.pageHint}；结构：${value.adapterReady ? '通过' : value.adapterReason}；值解析：${value.valueReady ? '通过' : value.valueReason}`
}
</script>

<template>
  <section class="page-stack">
    <header class="page-heading"><h1>开发者工具</h1></header>
    <el-alert
      title="开发者模式"
      description="只读维护工具仅在本次进程中可用，不会启用额外写动作、凭证或通用网络访问。"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-card>
      <template #header><strong>Connector 只读诊断</strong></template>
      <div class="button-row">
        <el-button @click="openDiagnostics">打开只读诊断工作区</el-button>
        <el-button @click="inspect">检查当前页面结构和值解析</el-button>
      </div>
      <p class="muted">{{ result }}</p>
    </el-card>
  </section>
</template>
