<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { ChatLineRound, Clock, Delete, EditPen, Fold, Expand, Plus } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'
import { goalApi, type ChatIntent as Intent } from '../api/goals'
import { getPositions } from '../api/client'
import ChatComposer from '../components/ChatComposer.vue'
import ChatMarkdown from '../components/ChatMarkdown.vue'
import ChatActions from '../components/ChatActions.vue'
import '../chat.css'
const route = useRoute(),
  router = useRouter(),
  cache = useQueryClient()
const selected = computed(() => (typeof route.query.id === 'string' ? route.query.id : ''))
const historyOpen = ref(window.innerWidth > 760),
  busy = ref(false),
  error = ref('')
let narrowViewport = window.innerWidth <= 760
function syncHistoryViewport() {
  const narrow = window.innerWidth <= 760
  if (narrow && !narrowViewport) historyOpen.value = false
  narrowViewport = narrow
}
onMounted(() => window.addEventListener('resize', syncHistoryViewport))
onUnmounted(() => window.removeEventListener('resize', syncHistoryViewport))
type Draft = { text: string; intent: Intent | null; position: string; revision: number }
const emptyDraft = (): Draft => ({ text: '', intent: null, position: '', revision: 0 })
const drafts = ref<Record<string, Draft>>({})
watch(
  selected,
  (id) => {
    drafts.value[id] ??= emptyDraft()
  },
  { immediate: true, flush: 'sync' },
)
const currentDraft = computed(() => drafts.value[selected.value])
const draft = computed({
  get: () => currentDraft.value.text,
  set: (text) => {
    currentDraft.value.text = text
    currentDraft.value.revision += 1
  },
})
const draftIntent = computed({
  get: () => currentDraft.value.intent,
  set: (intent) => {
    currentDraft.value.intent = intent
    currentDraft.value.revision += 1
  },
})
const draftPosition = computed({
  get: () => currentDraft.value.position,
  set: (position) => {
    currentDraft.value.position = position
    currentDraft.value.revision += 1
  },
})
const requests = new Map<
  string,
  { text: string; intent: Intent | null; position: string | null; id: string }
>()
const list = useQuery({ queryKey: ['goals'], queryFn: goalApi.list, refetchInterval: 1200 })
const goal = computed(() => list.data.value?.find((item) => item.id === selected.value))
const messages = useQuery({
  queryKey: computed(() => ['chat', selected.value]),
  queryFn: () => goalApi.messages(selected.value),
  enabled: computed(() => !!selected.value),
  refetchInterval: 1200,
})
const provider = useQuery({ queryKey: ['provider'], queryFn: goalApi.provider })
const positions = useQuery({ queryKey: ['chat-positions'], queryFn: () => getPositions() })
const processing = computed(() =>
  ['ready', 'thinking', 'waiting_tool'].includes(goal.value?.status ?? ''),
)
const messageArea = ref<HTMLElement>()
watch(
  () => messages.data.value?.length,
  async () => {
    await nextTick()
    if (messageArea.value) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      messageArea.value.scrollTo?.({
        top: messageArea.value.scrollHeight,
        behavior: reducedMotion ? 'auto' : 'smooth',
      })
    }
  },
)
async function act(fn: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await fn()
    await cache.invalidateQueries({ queryKey: ['goals'] })
    await cache.invalidateQueries({ queryKey: ['chat'] })
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败，请重试。'
  } finally {
    busy.value = false
  }
}
function choose(id = '') {
  historyOpen.value = false
  error.value = ''
  void router.push({ path: '/chat', query: id ? { id } : {} })
}
async function send(intent: Intent | null, position: string | null) {
  if (busy.value || processing.value || !draft.value.trim()) return
  const originalId = selected.value,
    state = currentDraft.value,
    revision = state.revision,
    text = state.text
  await act(async () => {
    let id = originalId
    if (!id) {
      id = (await goalApi.newConversation()).id
      // Move the same draft object so edits made during creation follow its new ID.
      drafts.value[id] = state
      if (drafts.value[originalId] === state) drafts.value[originalId] = emptyDraft()
      if (selected.value === originalId) await router.replace({ path: '/chat', query: { id } })
    }
    let request = requests.get(id)
    if (
      !request ||
      request.text !== text ||
      request.intent !== intent ||
      request.position !== position
    ) {
      request = { text, intent, position, id: crypto.randomUUID() }
      requests.set(id, request)
    }
    await goalApi.send(id, { text, intent, position_id: position, request_id: request.id })
    // A completion owns only the sent revision, never the currently selected UI.
    if (state.revision === revision) {
      state.text = ''
      state.intent = null
      state.position = ''
      state.revision += 1
    }
    requests.delete(id)
  })
}
async function forget(message: string) {
  try {
    await ElMessageBox.confirm(
      '此前对话中的条件和回复将不再用于后续回答，计划需要重新确认。聊天记录会保留，请重新说明要保留的条件。',
      '忘记此前条件',
      { type: 'warning' },
    )
    await act(() => goalApi.forget(selected.value, message))
  } catch {
    /* User cancelled. */
  }
}
async function rename() {
  if (!goal.value) return
  try {
    const result = await ElMessageBox.prompt('为这段会话命名', '重命名', {
      inputValue: goal.value.title || goal.value.text.slice(0, 32),
      inputValidator: (s: string) => !!s.trim() && s.length <= 80,
    })
    await act(() => goalApi.rename(selected.value, result.value))
  } catch {
    /* Cancel retains current title. */
  }
}
async function remove() {
  try {
    await ElMessageBox.confirm('删除此会话和聊天记录？已保存岗位、消息和日程会保留。', '删除会话', {
      type: 'warning',
    })
    await act(async () => {
      await goalApi.remove(selected.value)
      choose()
    })
  } catch {
    /* User cancelled. */
  }
}
</script>
<template>
  <section class="chat-page" aria-label="求职聊天">
    <aside
      id="conversation-history"
      class="chat-history"
      aria-label="会话记录"
      :class="{ 'is-open': historyOpen }"
    >
      <button type="button" class="chat-new" @click="choose()">
        <Plus aria-hidden="true" />新会话
      </button>
      <h2 class="chat-history-label"><Clock aria-hidden="true" />会话记录</h2>
      <p v-if="list.isError.value" role="alert">会话暂时无法加载</p>
      <button
        v-for="item in list.data.value"
        :key="item.id"
        type="button"
        class="chat-history-item"
        :class="{ selected: item.id === selected }"
        :aria-current="item.id === selected ? 'page' : undefined"
        :title="item.title || item.text.slice(0, 32) || '新会话'"
        @click="choose(item.id)"
      >
        <ChatLineRound aria-hidden="true" /><span>{{
          item.title || item.text.slice(0, 32) || '新会话'
        }}</span>
      </button>
    </aside>
    <div class="chat-content">
      <header class="chat-header">
        <button
          type="button"
          class="chat-history-toggle"
          aria-label="切换会话列表"
          title="切换会话列表"
          aria-controls="conversation-history"
          :aria-expanded="historyOpen"
          @click="historyOpen = !historyOpen"
        >
          <component :is="historyOpen ? Fold : Expand" aria-hidden="true" />
        </button>
        <span class="chat-title">{{ goal?.title || '求职助手' }}</span>
        <div v-if="goal" class="chat-header-actions">
          <button type="button" aria-label="重命名" title="重命名" @click="rename">
            <EditPen aria-hidden="true" /><span>重命名</span>
          </button>
          <button type="button" class="chat-delete" aria-label="删除" title="删除" @click="remove">
            <Delete aria-hidden="true" /><span>删除</span>
          </button>
        </div>
      </header>
      <div
        ref="messageArea"
        class="chat-messages"
        :class="{ 'is-empty': !selected }"
        role="log"
        aria-label="聊天记录"
      >
        <div v-if="!selected" class="chat-welcome">
          <div class="welcome-sky" aria-hidden="true">
            <i class="welcome-orbit" /><i class="pilot-plane" />
          </div>
          <h1>一起聊聊下一份工作</h1>
          <p>找岗位、分析机会，或整理你的求职进展。</p>
        </div>
        <p v-if="messages.isError.value" role="alert">记录加载失败，请稍后重试。</p>
        <article
          v-for="message in messages.data.value"
          :key="message.id"
          class="chat-message"
          :class="message.role"
        >
          <div class="chat-turn">
            <div class="chat-speaker">
              <span v-if="message.role === 'assistant'" class="assistant-mark" aria-hidden="true">
                <i class="pilot-plane" />
              </span>
              {{
                message.role === 'user'
                  ? '你'
                  : message.role === 'history'
                    ? '原目标 · 历史记录'
                    : '求职助手'
              }}
              <time :datetime="message.created_at"
                ><template v-if="message.role === 'history'">归档于 </template
                >{{
                  new Date(message.created_at).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                }}</time
              >
            </div>
            <ChatMarkdown :text="message.body" />
            <small v-if="!message.context_valid">仅保留为历史，不再用于后续回答</small>
            <button
              v-else-if="message.role === 'user'"
              class="chat-forget"
              type="button"
              @click="forget(message.id)"
            >
              忘记此前条件
            </button>
          </div>
        </article>
        <article
          v-if="goal && !messages.data.value?.length && goal.text"
          class="chat-message history"
        >
          <h3>原求职目标</h3>
          <ChatMarkdown :text="goal.text" />
          <p>{{ goal.summary }}</p>
          <small>此目标没有更早的聊天记录。</small>
        </article>
        <ul v-if="goal?.feedback.length" class="chat-feedback">
          <li v-for="item in goal.feedback" :key="String(item.id)">
            {{ item.text }}
            <small v-if="item.context_valid === false">仅保留为历史，不再参考</small>
            <button
              type="button"
              @click="act(() => goalApi.deleteFeedback(selected, String(item.id)))"
            >
              删除反馈
            </button>
          </li>
        </ul>
        <ChatActions
          v-if="goal && (messages.data.value?.length || goal.text)"
          :goal="goal"
          :busy="busy"
          @command="(cmd) => act(() => goalApi.command(selected, cmd))"
          @confirm="act(() => goalApi.confirm(selected, goal!.version))"
        />
      </div>
      <div class="chat-input-area" :class="{ 'is-empty': !selected }">
        <p v-if="provider.data.value && !provider.data.value.configured" role="alert">
          模型未配置，请先到 <router-link to="/settings/models">模型设置</router-link> 完成配置。
        </p>
        <p v-if="error" role="alert">{{ error }}</p>
        <ChatComposer
          :key="selected"
          v-model="draft"
          v-model:intent="draftIntent"
          v-model:position="draftPosition"
          :busy="busy || processing"
          :positions="positions.data.value?.items ?? []"
          @send="send"
        />
        <p class="chat-footnote">消息不会授予对外发送权限。Enter 发送，Shift+Enter 换行。</p>
      </div>
    </div>
  </section>
</template>
