<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'

defineProps<{ developerMode?: boolean }>()
const emit = defineEmits<{ navigate: [] }>()
const route = useRoute()
const active = computed(() => (route.path.startsWith('/positions/') ? '/' : route.path))
const items = [
  ['/', '岗位'],
  ['/automation/conversations', '消息'],
  ['/automation/calendar', '日程'],
  ['/profile', '我的资料'],
  ['/automation/settings', '设置'],
]
</script>

<template>
  <nav aria-label="主导航">
    <el-menu :default-active="active" router @select="emit('navigate')">
      <el-menu-item v-for="[path, title] in items" :key="path" :index="path">{{
        title
      }}</el-menu-item>
      <el-menu-item v-if="developerMode" index="/developer/connector">开发者模式</el-menu-item>
    </el-menu>
  </nav>
</template>
