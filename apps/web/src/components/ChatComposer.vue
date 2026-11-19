<script setup lang="ts">
import { ref } from 'vue'
import {
  ChatLineSquare,
  Close,
  Document,
  Histogram,
  Plus,
  Search,
  Top,
} from '@element-plus/icons-vue'
import type { ChatIntent as Intent } from '../api/goals'
const props = defineProps<{
  modelValue: string
  busy: boolean
  positions: { id: string; title: string | null; company: string | null }[]
}>()
const emit = defineEmits<{
  'update:modelValue': [text: string]
  send: [intent: Intent | null, position: string | null]
}>()
const intent = defineModel<Intent | null>('intent', { default: null })
const selectedPosition = defineModel<string>('position', { default: '' })
const open = ref(false)
const menu = ref<HTMLElement>()
const composing = ref(false)
const icons = { search: Search, analyze: Document, progress: Histogram, conditions: ChatLineSquare }
const options: { value: Intent; label: string; prompt: string }[] = [
  { value: 'search', label: '找岗位', prompt: '帮我找岗位，想去的城市和方向是…' },
  { value: 'analyze', label: '分析岗位', prompt: '分析这个岗位与我的匹配情况' },
  { value: 'progress', label: '查看求职进展', prompt: '查看当前求职进展' },
  { value: 'conditions', label: '调整求职条件', prompt: '我想调整求职条件：' },
]
function choose(value: Intent) {
  intent.value = value
  open.value = false
  selectedPosition.value = ''
  if (!props.modelValue.trim())
    emit('update:modelValue', options.find((o) => o.value === value)!.prompt)
}
function cancel() {
  intent.value = null
  selectedPosition.value = ''
}
function keydown(event: KeyboardEvent) {
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.isComposing &&
    !composing.value &&
    event.keyCode !== 229
  ) {
    event.preventDefault()
    if (!event.repeat) emit('send', intent.value, selectedPosition.value || null)
  }
}
function menuKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    open.value = false
    return
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  const buttons = Array.from(
    menu.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
  )
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  buttons[
    (index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1) + buttons.length) % buttons.length
  ]?.focus()
}
</script>
<template>
  <form class="chat-composer" @submit.prevent="emit('send', intent, selectedPosition || null)">
    <div v-if="intent" class="chat-intent">
      <span>{{ options.find((o) => o.value === intent)?.label }}</span>
      <button type="button" aria-label="取消功能选择" @click="cancel">
        <Close aria-hidden="true" />
      </button>
      <template v-if="intent === 'analyze'">
        <select v-model="selectedPosition" aria-label="选择分析岗位">
          <option value="">选择已有岗位</option>
          <option v-for="p in positions" :key="p.id" :value="p.id">
            {{ p.title || '未命名岗位' }} · {{ p.company || '公司未注明' }}
          </option>
        </select>
        <router-link to="/">添加岗位</router-link>
      </template>
    </div>
    <textarea
      :value="modelValue"
      aria-label="发送给求职助手"
      :placeholder="
        options.find((o) => o.value === intent)?.prompt ?? '告诉我你的求职想法，或问问当前进展…'
      "
      maxlength="4000"
      rows="3"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
      @keydown="keydown"
      @compositionstart="composing = true"
      @compositionend="composing = false"
    />
    <div class="chat-composer-bottom">
      <div ref="menu" class="chat-menu" @keydown="menuKey">
        <button
          type="button"
          aria-label="选择求职功能"
          title="选择求职功能"
          :aria-expanded="open"
          aria-haspopup="menu"
          @click="open = !open"
        >
          <Plus aria-hidden="true" />
        </button>
        <div v-if="open" class="chat-menu-options" role="menu" aria-label="求职功能">
          <button
            v-for="option in options"
            :key="option.value"
            type="button"
            role="menuitem"
            @click="choose(option.value)"
          >
            <component :is="icons[option.value]" aria-hidden="true" />{{ option.label }}
          </button>
        </div>
      </div>
      <span v-if="busy" role="status">本轮处理中，可继续编辑草稿</span>
      <button
        class="chat-send"
        type="submit"
        aria-label="发送 ↑"
        :disabled="busy || !modelValue.trim()"
      >
        <span>发送</span><Top aria-hidden="true" />
      </button>
    </div>
  </form>
</template>
