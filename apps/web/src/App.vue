<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useDesktop } from './desktop'

const route = useRoute()
const router = useRouter()
const desktop = useDesktop()
const guideDismissed = ref(false)

const phaseLabel = computed(() => {
  const labels: Record<string, string> = {
    ready: '业务核心可用',
    recoverable_error: '需要恢复',
    quiescing: '正在安全退出',
    stopping_core: '正在停止服务',
  }
  return labels[desktop.state.value?.phase ?? ''] ?? '正在连接'
})
const connectorLabel = computed(() => {
  const labels: Record<string, string> = {
    disabled: 'Connector 未启用',
    ready: 'Connector 可运行',
    paused: 'Connector 已暂停',
    login_required: 'BOSS 需要登录',
    challenge: 'BOSS 需要接管',
    incompatible: 'BOSS 页面不兼容',
    stopped: '自动化已停止',
  }
  return labels[desktop.state.value?.connectorState ?? 'disabled'] ?? 'Connector 状态未知'
})
const showGuide = computed(
  () =>
    desktop.available &&
    !guideDismissed.value &&
    (desktop.state.value?.phase !== 'ready' ||
      !desktop.state.value?.desktopConnected ||
      !desktop.state.value?.riskConfirmed ||
      !['ready', 'hidden', 'visible'].includes(desktop.state.value?.bossWindowState ?? 'closed')),
)

function goToRiskSettings() {
  void router.push('/automation/settings')
}
</script>

<template>
  <el-container class="shell">
    <el-header class="topbar">
      <router-link class="brand" to="/">JobPilot</router-link>
      <nav aria-label="主导航">
        <router-link :class="{ active: route.path === '/' }" to="/">岗位</router-link>
        <router-link :class="{ active: route.path === '/profile' }" to="/profile"
          >我的画像</router-link
        >
        <router-link
          :class="{ active: route.path === '/automation/pipeline' }"
          to="/automation/pipeline"
          >Pipeline</router-link
        >
        <router-link
          :class="{ active: route.path === '/automation/conversations' }"
          to="/automation/conversations"
          >沟通</router-link
        >
        <router-link
          :class="{ active: route.path === '/automation/calendar' }"
          to="/automation/calendar"
          >日历</router-link
        >
        <router-link
          :class="{ active: route.path === '/automation/notifications' }"
          to="/automation/notifications"
          >通知</router-link
        >
        <router-link :class="{ active: route.path === '/automation/stats' }" to="/automation/stats"
          >统计</router-link
        >
        <router-link
          :class="{ active: route.path === '/automation/settings' }"
          to="/automation/settings"
          >自动化设置</router-link
        >
        <router-link
          v-if="desktop.state.value?.developerMode"
          class="developer-link"
          :class="{ active: route.path === '/developer/connector' }"
          to="/developer/connector"
          >开发者模式</router-link
        >
      </nav>
    </el-header>

    <section v-if="desktop.available" class="desktop-status" aria-label="桌面运行状态">
      <span :class="{ alert: desktop.state.value?.phase === 'recoverable_error' }">
        {{ phaseLabel }}
      </span>
      <span>{{ desktop.state.value?.desktopConnected ? '桌面服务已连接' : '桌面服务未连接' }}</span>
      <span>{{ connectorLabel }}</span>
      <span>{{
        desktop.state.value?.bossWindowState === 'login_required'
          ? 'BOSS 需要登录'
          : `BOSS：${desktop.state.value?.bossWindowState ?? '未打开'}`
      }}</span>
      <strong v-if="desktop.state.value?.emergencyStopped">紧急停止已生效</strong>
      <el-button size="small" @click="desktop.openBoss">打开/返回 BOSS 工作区</el-button>
      <el-button
        v-if="desktop.state.value?.availableActions.includes('retry')"
        size="small"
        @click="desktop.retry"
        >重试</el-button
      >
    </section>

    <section v-if="showGuide" class="first-run-guide" aria-label="首次使用引导">
      <div>
        <b>1. 业务核心</b>
        <span>{{ desktop.state.value?.backendReady ? '已就绪' : '正在准备或需要恢复' }}</span>
      </div>
      <div>
        <b>2. 桌面服务</b>
        <span>{{ desktop.state.value?.desktopConnected ? '已自动连接' : '正在自动连接' }}</span>
      </div>
      <div>
        <b>3. 自动化风险确认</b>
        <span>{{ desktop.state.value?.riskConfirmed ? '已确认' : '请在自动化设置中确认' }}</span>
      </div>
      <div>
        <b>4. BOSS 登录</b>
        <span>{{
          desktop.state.value?.bossWindowState === 'login_required'
            ? '等待你登录'
            : '打开工作区检查登录状态'
        }}</span>
      </div>
      <div class="guide-actions">
        <el-button size="small" @click="goToRiskSettings">前往自动化设置</el-button>
        <el-button size="small" type="primary" @click="desktop.openBoss"
          >打开 BOSS 工作区</el-button
        >
        <el-button size="small" text @click="guideDismissed = true">稍后继续</el-button>
      </div>
    </section>

    <el-main class="main"><router-view /></el-main>
  </el-container>
</template>
