<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useDesktop } from '../desktop'
import { ElMessage } from 'element-plus'
const desktop = useDesktop()
const autostart = ref(false)
onMounted(async () => {
  if (desktop.available) autostart.value = (await desktop.getAutostart()) ?? false
})
async function setAutostart(value: string | number | boolean) {
  try {
    await desktop.setAutostart(Boolean(value))
    autostart.value = Boolean(value)
  } catch {
    ElMessage.error('启动设置保存失败，请重试。')
  }
}
</script>
<template>
  <section class="page-stack">
    <header class="page-heading"><h1>通用</h1></header>

    <el-card>
      <template #header><strong>桌面与 BOSS 工作区</strong></template>
      <div v-if="desktop.available" class="button-row desktop-actions">
        <el-button @click="desktop.takeOverBoss">由我接管 BOSS</el-button>
        <el-button type="warning" plain @click="desktop.clearBossSession"
          >退出 BOSS 并清除登录状态</el-button
        >
        <el-switch :model-value="autostart" active-text="登录电脑后启动" @change="setAutostart" />
      </div>
      <p v-else class="muted">请在 JobPilot 桌面应用中管理 BOSS 工作区。</p>
    </el-card>
  </section>
</template>
