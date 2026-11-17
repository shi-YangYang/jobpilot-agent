<script setup lang="ts">
import { labelFor } from '../presentation'
import { onMounted, ref } from 'vue'

import { automationApi, type JobNotification } from '../api/automation'

const items = ref<JobNotification[]>([])

async function load() {
  items.value = await automationApi.notifications()
  await Promise.all(items.value.filter((item) => !item.read_at).map((item) => mark(item)))
}
async function mark(item: JobNotification, processed = false) {
  const updated = processed
    ? await automationApi.processNotification(item.id)
    : await automationApi.readNotification(item.id)
  Object.assign(item, updated)
}
onMounted(load)
</script>

<template>
  <section class="page-stack">
    <el-card>
      <div
        v-for="item in items"
        :key="item.id"
        :class="['notification-row', { unread: !item.read_at }]"
      >
        <div>
          <el-tag>{{ labelFor(item.type) }}</el-tag>
          <p>{{ item.safe_summary }}</p>
          <small>{{ new Date(item.created_at).toLocaleString('zh-CN') }}</small>
        </div>
        <router-link v-if="item.target_url" :to="item.target_url">查看事项</router-link>
      </div>
      <el-empty v-if="!items.length" description="暂无通知" />
    </el-card>
  </section>
</template>
