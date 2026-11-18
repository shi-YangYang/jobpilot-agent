<script setup lang="ts">
import { ref } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { ElMessage } from 'element-plus'
import { useDesktop } from '../desktop'
import { goalApi, type Goal } from '../api/goals'

const desktop = useDesktop()
const queryClient = useQueryClient()
const text = ref('')
const editing = ref<string | null>(null)
const feedback = ref('')
const busy = ref(false)
const risk = ref(false)
const query = useQuery({ queryKey: ['goals'], queryFn: goalApi.list, refetchInterval: 1500 })
const statuses: Record<string, string> = {
  ready: '准备下一步',
  thinking: '正在整理',
  awaiting_confirmation: '请确认计划',
  waiting_user: '等待你的反馈',
  waiting_tool: '等待执行结果',
  paused: '已暂停',
  completed: '已完成',
  failed: '执行未完成',
  unknown: '结果待核对',
}
async function act(action: () => Promise<unknown>) {
  busy.value = true
  try {
    await action()
    await queryClient.invalidateQueries({ queryKey: ['goals'] })
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '操作失败')
  } finally {
    busy.value = false
  }
}
function editGoal(goal: Goal) {
  text.value = goal.text
  editing.value = goal.id
  void act(() => goalApi.command(goal.id, 'pause'))
}
</script>

<template>
  <section class="card goal-panel" aria-label="求职目标">
    <h2>求职目标</h2>
    <form
      @submit.prevent="
        act(async () => {
          if (editing) await goalApi.edit(editing, text)
          else await goalApi.create(text)
          text = ''
          editing = null
        })
      "
    >
      <el-input
        v-model="text"
        type="textarea"
        aria-label="描述求职目标"
        placeholder="想找什么岗位、在哪个城市？也可以说明不考虑的条件。"
        maxlength="4000"
      />
      <el-button native-type="submit" type="primary" :disabled="busy || text.trim().length < 2"
        >交给助手</el-button
      >
    </form>
    <p v-if="query.isError.value" role="alert">目标暂时无法加载，请稍后重试。</p>
    <article v-for="goal in query.data.value" :key="goal.id" class="goal-item">
      <div class="goal-heading">
        <h3>{{ goal.text }}</h3>
        <el-tag>{{ goal.mode === 'demo' ? '演示模式 · 示例决策' : '真实模型' }}</el-tag>
      </div>
      <p>{{ statuses[goal.status] ?? goal.status }} · {{ goal.summary }}</p>
      <template v-if="goal.plan.scope">
        <p>
          计划：{{ (goal.plan.scope as { keywords: string[] }).keywords.join('、') }} ·
          {{ (goal.plan.scope as { city: string }).city }}
        </p>
        <p v-if="(goal.plan.scope as { excluded_companies?: string[] }).excluded_companies?.length">
          排除：{{
            (goal.plan.scope as { excluded_companies: string[] }).excluded_companies.join('、')
          }}
        </p>
        <p>
          薪资范围：{{ (goal.plan.scope as { salary_min?: number }).salary_min ?? '未限定' }} ～
          {{ (goal.plan.scope as { salary_max?: number }).salary_max ?? '未限定' }}
        </p>
      </template>
      <p v-if="goal.waiting_reason" role="status">{{ goal.waiting_reason }}</p>
      <template v-if="goal.status === 'awaiting_confirmation'">
        <el-checkbox v-model="risk"
          >我确认此范围，仅授权搜索和评估；已了解平台使用风险，不授权发送消息。</el-checkbox
        >
        <el-button
          :disabled="busy || !risk"
          type="primary"
          @click="act(() => goalApi.confirm(goal.id, goal.version))"
          >确认计划并开始</el-button
        >
      </template>
      <div class="toolbar">
        <el-button
          v-if="!['paused', 'completed'].includes(goal.status)"
          :disabled="busy"
          @click="act(() => goalApi.command(goal.id, 'pause'))"
          >暂停</el-button
        >
        <el-button
          v-if="['paused', 'completed', 'failed', 'waiting_user'].includes(goal.status)"
          :disabled="busy"
          @click="act(() => goalApi.command(goal.id, 'resume'))"
          >继续</el-button
        >
        <el-button :disabled="busy" @click="editGoal(goal)">修改目标</el-button>
        <el-button
          v-if="['paused', 'completed'].includes(goal.status)"
          :disabled="busy"
          @click="act(() => goalApi.remove(goal.id))"
          >删除目标</el-button
        >
        <el-button
          v-if="desktop.available && goal.status === 'waiting_tool'"
          @click="desktop.openBoss()"
          >打开 BOSS</el-button
        >
        <span v-else-if="goal.status === 'waiting_tool'">BOSS 搜索需要桌面版</span>
      </div>
      <div v-if="goal.position_ids.length">
        <h4>已找到的岗位</h4>
        <router-link v-for="(id, index) in goal.position_ids" :key="id" :to="`/positions/${id}`"
          >岗位 {{ index + 1 }} </router-link
        >
      </div>
      <div class="toolbar">
        <router-link to="/automation/conversations">查看消息</router-link
        ><router-link to="/automation/calendar">查看日程</router-link
        ><router-link to="/automation/approvals">待确认事项</router-link>
      </div>
      <ul v-if="goal.feedback.length">
        <li v-for="item in goal.feedback" :key="String(item.id)">
          {{ item.text }}
          <el-button text @click="act(() => goalApi.deleteFeedback(goal.id, String(item.id)))"
            >删除反馈</el-button
          >
        </li>
      </ul>
      <form
        @submit.prevent="
          act(async () => {
            await goalApi.feedback(goal.id, feedback)
            feedback = ''
          })
        "
      >
        <el-input
          v-model="feedback"
          aria-label="补充反馈"
          placeholder="这些岗位哪里不合适？说清原因，下一轮会据此调整。"
          maxlength="1000"
        />
        <el-button native-type="submit" :disabled="busy || !feedback.trim()">提交反馈</el-button>
      </form>
    </article>
  </section>
</template>

<style scoped>
.goal-panel {
  margin-bottom: 24px;
}
.goal-item {
  border-top: 1px solid var(--el-border-color);
  margin-top: 20px;
  padding-top: 16px;
}
.goal-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
form {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 12px 0;
}
h3 {
  overflow-wrap: anywhere;
}
@media (max-width: 600px) {
  form {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
