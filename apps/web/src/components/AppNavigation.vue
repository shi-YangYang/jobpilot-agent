<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import {
  Briefcase,
  Calendar,
  ChatLineRound,
  ChatDotRound,
  Connection,
  Cpu,
  Document,
  MagicStick,
  Setting,
  Tools,
  User,
} from '@element-plus/icons-vue'

defineProps<{ developerMode?: boolean }>()
const emit = defineEmits<{ navigate: [] }>()
const route = useRoute()
const active = computed(() => (route.path.startsWith('/positions/') ? '/' : route.path))
const items = [
  { path: '/chat', title: '聊天', icon: ChatDotRound },
  { path: '/', title: '岗位', icon: Briefcase },
  { path: '/automation/conversations', title: '消息', icon: ChatLineRound },
  { path: '/automation/calendar', title: '日程', icon: Calendar },
  { path: '/profile', title: '我的资料', icon: User },
]
const settingsItems = [
  { path: '/settings/models', title: '模型', icon: Cpu },
  { path: '/settings/assistant', title: '求职助手', icon: MagicStick },
  { path: '/settings/templates', title: '消息模板', icon: Document },
  { path: '/settings/general', title: '通用', icon: Tools },
]
</script>

<template>
  <nav aria-label="主导航">
    <el-menu
      :default-active="active"
      :default-openeds="route.path.startsWith('/settings') ? ['settings'] : []"
      router
      @select="emit('navigate')"
    >
      <el-menu-item v-for="item in items" :key="item.path" :index="item.path">
        <el-icon class="navigation-icon" :size="18" aria-hidden="true">
          <component :is="item.icon" />
        </el-icon>
        <span>{{ item.title }}</span>
      </el-menu-item>
      <el-sub-menu index="settings">
        <template #title>
          <el-icon class="navigation-icon" :size="18" aria-hidden="true"><Setting /></el-icon>
          <span>设置</span>
        </template>
        <el-menu-item v-for="item in settingsItems" :key="item.path" :index="item.path">
          <el-icon class="navigation-icon" :size="18" aria-hidden="true">
            <component :is="item.icon" />
          </el-icon>
          <span>{{ item.title }}</span>
        </el-menu-item>
      </el-sub-menu>
      <el-menu-item v-if="developerMode" index="/developer/connector">
        <el-icon class="navigation-icon" :size="18" aria-hidden="true"><Connection /></el-icon>
        <span>开发者模式</span>
      </el-menu-item>
    </el-menu>
  </nav>
</template>
