<script setup lang="ts">
import { ref } from 'vue'
import { Expand } from '@element-plus/icons-vue'
import zhCn from 'element-plus/es/locale/lang/zh-cn'

import { useDesktop } from './desktop'
import AppNavigation from './components/AppNavigation.vue'

const desktop = useDesktop()
const navigationOpen = ref(false)
</script>

<template>
  <el-config-provider :locale="zhCn">
    <div class="shell">
      <aside class="sidebar">
        <router-link class="brand" to="/"
          ><span class="brand-mark" aria-hidden="true"><i class="pilot-plane" /></span
          >JobPilot</router-link
        >
        <AppNavigation :developer-mode="desktop.state.value?.developerMode" />
      </aside>
      <el-drawer
        v-model="navigationOpen"
        title="JobPilot"
        direction="ltr"
        size="272px"
        class="navigation-drawer"
      >
        <template #header="{ titleId, titleClass }">
          <span :id="titleId" :class="[titleClass, 'brand']">
            <span class="brand-mark" aria-hidden="true"><i class="pilot-plane" /></span>JobPilot
          </span>
        </template>
        <AppNavigation
          :developer-mode="desktop.state.value?.developerMode"
          @navigate="navigationOpen = false"
        />
      </el-drawer>
      <div class="workspace">
        <header class="mobile-header">
          <router-link class="brand" to="/"
            ><span class="brand-mark" aria-hidden="true"><i class="pilot-plane" /></span>JobPilot
          </router-link>
          <el-button :icon="Expand" aria-label="打开导航" @click="navigationOpen = true"
            >菜单</el-button
          >
        </header>
        <main class="main"><router-view /></main>
      </div>
    </div>
  </el-config-provider>
</template>
