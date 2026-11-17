<script setup lang="ts">
import { labelFor } from '../presentation'
import { ElMessage, ElMessageBox } from 'element-plus'
import { onMounted, ref, computed } from 'vue'

import { useRoute, useRouter } from 'vue-router'
import NotificationView from './NotificationView.vue'
import { automationApi, type Approval, type Conversation } from '../api/automation'

const conversations = ref<Conversation[]>([])
const approvals = ref<Approval[]>([])
const query = ref('')
const route = useRoute()
const router = useRouter()
const tab = computed({
  get: () => String(route.query.tab ?? 'approvals'),
  set: (value) => {
    void router.replace({ query: { ...route.query, tab: value } })
  },
})
const selectedAttachment = ref<{ id: string; summary: string; fileName: string } | null>(null)
const positions = ref<Record<string, { title: string | null; company: string | null }>>({})
const visibleConversations = computed(() =>
  conversations.value.filter(
    (item) => !route.query.position_id || item.position_id === route.query.position_id,
  ),
)
import { getPosition } from '../api/client'
const conversationError = ref('')
const approvalError = ref('')
const loadError = computed(() =>
  tab.value === 'chats'
    ? conversationError.value
    : tab.value === 'approvals'
      ? approvalError.value
      : '',
)

async function load() {
  const [chatResult, approvalResult] = await Promise.allSettled([
    automationApi.conversations(query.value),
    automationApi.approvals(),
  ])
  conversationError.value = chatResult.status === 'rejected' ? '聊天记录暂时无法加载，请重试。' : ''
  approvalError.value =
    approvalResult.status === 'rejected' ? '待确认事项暂时无法加载，请重试。' : ''
  if (chatResult.status === 'fulfilled') conversations.value = chatResult.value
  if (approvalResult.status === 'fulfilled') approvals.value = approvalResult.value
  for (const item of conversations.value) {
    try {
      positions.value[item.position_id] = await getPosition(item.position_id)
    } catch {
      /* Keep messages available without optional position context. */
    }
  }
}

async function decide(item: Approval, decision: 'approved' | 'rejected') {
  await automationApi.decideApproval(item.id, decision)
  ElMessage.success(
    item.kind === 'unknown_action_result'
      ? '已记录人工核对；原动作不会重试。'
      : decision === 'approved'
        ? '已批准，动作进入受控队列'
        : '已拒绝，不会产生平台动作',
  )
  await load()
}

async function removeConversation(item: Conversation) {
  await ElMessageBox.confirm('删除该岗位的全部聊天正文？此操作无法撤销。', '删除岗位聊天', {
    type: 'warning',
  })
  await automationApi.deletePositionMessages(item.position_id)
  await load()
}

async function removeMessage(conversation: Conversation, messageId: string) {
  await ElMessageBox.confirm('只删除这一条聊天正文？', '删除单条消息', { type: 'warning' })
  await automationApi.deleteMessage(conversation.id, messageId)
  await load()
}

async function removeAllMessages() {
  await ElMessageBox.confirm('删除全部岗位的聊天正文？该操作不可从产品界面撤销。', '删除全部聊天', {
    type: 'warning',
  })
  await automationApi.deleteAllMessages()
  await load()
}

async function requestAttachment(conversation: Conversation) {
  if (!window.jobpilotDesktop?.selectAttachment) {
    ElMessage.info('请在 JobPilot 桌面应用中选择附件。')
    return
  }
  try {
    selectedAttachment.value = await window.jobpilotDesktop.selectAttachment(conversation.id)
    await load()
  } catch {
    ElMessage.error('附件未发送。请检查助手授权与会话后重新选择。')
  }
}
async function confirmAttachment() {
  if (!selectedAttachment.value) return
  try {
    await automationApi.decideApproval(selectedAttachment.value.id, 'approved')
    selectedAttachment.value = null
    await load()
    ElMessage.success('已确认本次发送')
  } catch (error) {
    ElMessage.error((error as Error).message)
  }
}
function localTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  )
}

onMounted(load)
</script>

<template>
  <section class="page-stack">
    <header class="page-heading">
      <div>
        <h1>消息</h1>
      </div>
    </header>
    <el-tabs v-model="tab"
      ><el-tab-pane label="待我确认" name="approvals" /><el-tab-pane
        label="聊天"
        name="chats" /><el-tab-pane label="通知" name="notifications"
    /></el-tabs>
    <NotificationView v-if="tab === 'notifications'" />
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon
      ><el-button text type="primary" @click="load">重新加载</el-button></el-alert
    >
    <el-card v-if="tab === 'chats'">
      <div class="toolbar">
        <el-input
          v-model="query"
          aria-label="搜索聊天内容"
          placeholder="搜索聊天内容"
          @keyup.enter="load"
        /><el-button @click="load">搜索</el-button>
        <el-button type="danger" plain @click="removeAllMessages">删除全部聊天</el-button>
      </div>
    </el-card>
    <el-card v-if="tab === 'approvals' && approvals.some((item) => item.status === 'pending')">
      <template #header><strong>待确认事项</strong></template>
      <div
        v-for="item in approvals.filter((value) => value.status === 'pending')"
        :key="item.id"
        class="approval-row"
      >
        <div>
          <el-tag type="warning">{{ labelFor(item.kind) }}</el-tag>
          <p>{{ item.summary ?? '本地密钥无法解密该摘要' }}</p>
        </div>
        <div class="button-row">
          <el-button @click="decide(item, 'rejected')">拒绝</el-button
          ><el-button type="primary" @click="decide(item, 'approved')">{{
            item.kind === 'unknown_action_result' ? '已在 BOSS 核对' : '确认本次操作'
          }}</el-button>
        </div>
      </div>
    </el-card>
    <el-card v-if="tab === 'chats' && !loadError && !visibleConversations.length"
      ><el-empty description="暂无沟通记录"
    /></el-card>
    <template v-if="tab === 'chats'">
      <el-card v-for="conversation in visibleConversations" :key="conversation.id">
        <template #header
          ><div class="card-title">
            <router-link :to="`/positions/${conversation.position_id}`"
              >{{ positions[conversation.position_id]?.company }} ·
              {{ positions[conversation.position_id]?.title || '岗位沟通' }}</router-link
            ><el-button type="danger" link @click="removeConversation(conversation)"
              >删除该岗位聊天</el-button
            >
          </div></template
        >
        <div
          v-for="message in conversation.messages"
          :key="message.id"
          :class="['message-bubble', message.direction]"
        >
          <div class="card-title">
            <small
              >{{ localTime(message.platform_time) }} ·
              {{ labelFor(message.intent ?? '未分类') }}</small
            >
            <el-button link type="danger" @click="removeMessage(conversation, message.id)"
              >删除此条</el-button
            >
          </div>
          <p>{{ message.decryptable ? message.body : '本地密钥无法解密这条消息' }}</p>
        </div>
        <el-button @click="requestAttachment(conversation)">选择附件</el-button>
        <el-empty v-if="!conversation.messages.length" description="聊天正文已删除" />
      </el-card>
    </template>
    <el-empty
      v-if="tab === 'approvals' && !approvals.some((item) => item.status === 'pending')"
      description="暂无待确认事项"
    />
    <el-dialog
      :model-value="!!selectedAttachment"
      title="确认本次附件发送"
      width="min(480px, 94vw)"
      @close="selectedAttachment = null"
    >
      <p>{{ selectedAttachment?.summary }}</p>
      <template #footer
        ><el-button @click="selectedAttachment = null">稍后处理</el-button
        ><el-button type="primary" @click="confirmAttachment">确认本次发送</el-button></template
      >
    </el-dialog>
  </section>
</template>
