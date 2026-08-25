<script setup lang="ts">
import { useRoute } from 'vue-router'

const route = useRoute()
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
      </nav>
    </el-header>
    <el-main class="main"><router-view /></el-main>
  </el-container>
</template>
