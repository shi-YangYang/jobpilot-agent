<script setup lang="ts">
import { Calendar, ChatLineRound, CircleCheck, List, Tickets } from '@element-plus/icons-vue'
import type { Goal } from '../api/goals'
import { useDesktop } from '../desktop'
const props = defineProps<{ goal: Goal; busy: boolean }>()
const emit = defineEmits<{ command: [command: 'pause' | 'resume'] }>()
const desktop = useDesktop()
const statuses: Record<string, string> = {
  ready: '已提交',
  thinking: '正在处理',
  waiting_tool: '执行中',
  waiting_user: '等待你的回复',
  paused: '已暂停',
  completed: '已完成',
  failed: '处理失败',
  unknown: '结果待核对',
}
</script>
<template>
  <section class="chat-actions" :data-status="goal.status" aria-label="当前行动">
    <div class="chat-action-heading">
      <span class="chat-action-icon" aria-hidden="true"><List /></span>
      <strong>{{ statuses[goal.status] ?? goal.status }}</strong>
      <button
        v-if="!['paused', 'completed'].includes(goal.status)"
        type="button"
        :disabled="busy"
        @click="emit('command', 'pause')"
      >
        暂停
      </button>
      <button
        v-if="['paused', 'failed'].includes(goal.status)"
        type="button"
        :disabled="busy"
        @click="emit('command', 'resume')"
      >
        继续
      </button>
    </div>
    <p v-if="goal.waiting_reason" role="status">{{ goal.waiting_reason }}</p>
    <div v-if="goal.position_ids.length" class="chat-result-links">
      <router-link v-for="(id, index) in goal.position_ids" :key="id" :to="`/positions/${id}`"
        ><Tickets aria-hidden="true" />岗位 {{ index + 1 }}</router-link
      >
    </div>
    <div class="chat-result-links">
      <router-link to="/automation/conversations"
        ><ChatLineRound aria-hidden="true" />消息</router-link
      ><router-link to="/automation/calendar"><Calendar aria-hidden="true" />日程</router-link
      ><router-link to="/automation/approvals"
        ><CircleCheck aria-hidden="true" />待确认事项</router-link
      ><button
        v-if="desktop.available && goal.status === 'waiting_tool'"
        type="button"
        @click="desktop.openBoss()"
      >
        打开 BOSS
      </button>
    </div>
  </section>
</template>
