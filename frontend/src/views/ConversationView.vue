<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus'
import { onMounted, reactive, ref } from 'vue'

import { automationApi, type Approval, type Conversation } from '../api/automation'

const conversations = ref<Conversation[]>([])
const approvals = ref<Approval[]>([])
const query = ref('')
const attachmentDrafts = reactive<
  Record<string, { file_path: string; file_version: string; recipient_reference: string }>
>({})

function attachmentDraft(conversationId: string) {
  attachmentDrafts[conversationId] ??= {
    file_path: '',
    file_version: '',
    recipient_reference: '',
  }
  return attachmentDrafts[conversationId]
}

async function load() {
  try {
    ;[conversations.value, approvals.value] = await Promise.all([
      automationApi.conversations(query.value),
      automationApi.approvals(),
    ])
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '沟通记录加载失败。')
  }
}

async function decide(item: Approval, decision: 'approved' | 'rejected') {
  await automationApi.decideApproval(item.id, decision)
  ElMessage.success(
    decision === 'approved' ? '已批准，动作进入受控队列' : '已拒绝，不会产生平台动作',
  )
  await load()
}

async function removeConversation(item: Conversation) {
  await ElMessageBox.confirm('删除后普通产品 API 不再返回该岗位聊天正文。', '删除岗位聊天', {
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

function selectAttachment(conversationId: string, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const rawPath = (file as unknown as { path?: unknown }).path
  const path = typeof rawPath === 'string' ? rawPath : ''
  if (!path) {
    ElMessage.warning('当前浏览器未提供本地绝对路径，请在 Companion 桌面窗口中选择或手动填写。')
    return
  }
  attachmentDraft(conversationId).file_path = path
}

async function requestAttachment(conversation: Conversation) {
  const draft = attachmentDraft(conversation.id)
  if (!draft.file_path || !draft.file_version || !draft.recipient_reference) {
    ElMessage.warning('请选择附件，并填写文件版本与接收对象。')
    return
  }
  await automationApi.requestAttachmentApproval(conversation.id, { ...draft })
  ElMessage.success('附件尚未发送，已创建本次专属的逐次批准事项')
  draft.file_path = ''
  draft.file_version = ''
  draft.recipient_reference = ''
  await load()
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
        <p class="eyebrow">CONVERSATIONS</p>
        <h1>沟通与确认</h1>
        <p>聊天上下文按岗位隔离；通知不会展示完整正文。</p>
      </div>
    </header>
    <el-card>
      <div class="toolbar">
        <el-input
          v-model="query"
          placeholder="在已解密的岗位聊天中搜索"
          @keyup.enter="load"
        /><el-button @click="load">搜索</el-button>
        <el-button type="danger" plain @click="removeAllMessages">删除全部聊天</el-button>
      </div>
    </el-card>
    <el-card v-if="approvals.some((item) => item.status === 'pending')">
      <template #header><strong>待确认事项</strong></template>
      <div
        v-for="item in approvals.filter((value) => value.status === 'pending')"
        :key="item.id"
        class="approval-row"
      >
        <div>
          <el-tag type="warning">{{ item.kind }}</el-tag>
          <p>{{ item.summary ?? '本地密钥无法解密该摘要' }}</p>
        </div>
        <div class="button-row">
          <el-button @click="decide(item, 'rejected')">拒绝</el-button
          ><el-button type="primary" @click="decide(item, 'approved')">逐次批准</el-button>
        </div>
      </div>
    </el-card>
    <el-card v-for="conversation in conversations" :key="conversation.id">
      <template #header
        ><div class="card-title">
          <strong>岗位沟通</strong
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
          <small>{{ localTime(message.platform_time) }} · {{ message.intent ?? '未分类' }}</small>
          <el-button link type="danger" @click="removeMessage(conversation, message.id)"
            >删除此条</el-button
          >
        </div>
        <p>{{ message.decryptable ? message.body : '本地密钥无法解密这条消息' }}</p>
      </div>
      <div class="attachment-request">
        <strong>选择个人资料并逐次批准</strong>
        <input
          type="file"
          aria-label="选择附件"
          @change="selectAttachment(conversation.id, $event)"
        />
        <el-input
          v-model="attachmentDraft(conversation.id).file_path"
          placeholder="附件绝对路径（仅保存在本地密文中）"
        />
        <el-input
          v-model="attachmentDraft(conversation.id).file_version"
          placeholder="文件版本，例如 resume-v3"
        />
        <el-input
          v-model="attachmentDraft(conversation.id).recipient_reference"
          placeholder="本次接收对象标识"
        />
        <el-button type="primary" @click="requestAttachment(conversation)"
          >发起本次附件批准</el-button
        >
        <small>批准前动作数保持为零；批准只对本文件版本与本接收对象生效。</small>
      </div>
      <el-empty v-if="!conversation.messages.length" description="聊天正文已删除" />
    </el-card>
  </section>
</template>
