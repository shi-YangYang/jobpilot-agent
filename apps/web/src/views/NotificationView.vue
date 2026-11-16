<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { automationApi, type JobNotification } from '../api/automation'

const items = ref<JobNotification[]>([])

async function load() {
  items.value = await automationApi.notifications()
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
    <header class="page-heading">
      <div>
        <p class="eyebrow">NOTIFICATIONS</p>
        <h1>通知中心</h1>
        <p>摘要经过脱敏，不包含完整聊天、联系方式、JD、简历或密钥。</p>
      </div>
    </header>
    <el-card>
      <div
        v-for="item in items"
        :key="item.id"
        :class="['notification-row', { unread: !item.read_at }]"
      >
        <div>
          <el-tag>{{ item.type }}</el-tag>
          <p>{{ item.safe_summary }}</p>
          <small>{{ new Date(item.created_at).toLocaleString('zh-CN') }}</small>
        </div>
        <div class="button-row">
          <el-button v-if="!item.read_at" @click="mark(item)">标为已读</el-button
          ><el-button v-if="!item.processed_at" type="primary" @click="mark(item, true)"
            >标为已处理</el-button
          >
        </div>
      </div>
      <el-empty v-if="!items.length" description="暂无通知" />
    </el-card>
  </section>
</template>
