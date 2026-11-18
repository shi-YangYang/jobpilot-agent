<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Goal } from '../api/goals'
import { useDesktop } from '../desktop'
const props = defineProps<{ goal: Goal; busy: boolean }>()
const emit = defineEmits<{ command: [command: 'pause' | 'resume']; confirm: [] }>()
const risk = ref(false)
watch(
  () => [props.goal.id, props.goal.version],
  () => {
    risk.value = false
  },
)
const desktop = useDesktop()
const statuses: Record<string, string> = {
  ready: '已提交',
  thinking: '正在处理',
  awaiting_confirmation: '请确认计划',
  waiting_tool: '执行中',
  waiting_user: '等待你的回复',
  paused: '已暂停',
  completed: '已完成',
  failed: '处理失败',
  unknown: '结果待核对',
}
</script>
<template>
  <section class="chat-actions" aria-label="当前行动">
    <div class="chat-action-heading">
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
    <template v-if="goal.status === 'awaiting_confirmation'">
      <p v-if="goal.plan.scope">
        {{ (goal.plan.scope as { keywords: string[] }).keywords.join('、') }} ·
        {{ (goal.plan.scope as { city: string }).city }}<br />薪资：{{
          (goal.plan.scope as { salary_min?: number }).salary_min ?? '未限定'
        }}
        ～ {{ (goal.plan.scope as { salary_max?: number }).salary_max ?? '未限定' }}<br />排除：{{
          (goal.plan.scope as { excluded_companies: string[] }).excluded_companies.join('、') ||
          '无'
        }}
      </p>
      <p v-else>仅评估所选岗位</p>
      <label
        ><input
          v-model="risk"
          type="checkbox"
        />我确认此范围及平台使用风险，仅授权计划中的搜索和评估，不授权发送消息。</label
      >
      <button type="button" :disabled="busy || !risk" @click="emit('confirm')">
        确认计划并开始
      </button>
    </template>
    <div v-if="goal.position_ids.length" class="chat-result-links">
      <router-link v-for="(id, index) in goal.position_ids" :key="id" :to="`/positions/${id}`"
        >岗位 {{ index + 1 }}</router-link
      >
    </div>
    <div class="chat-result-links">
      <router-link to="/automation/conversations">消息</router-link
      ><router-link to="/automation/calendar">日程</router-link
      ><router-link to="/automation/approvals">待确认事项</router-link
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
