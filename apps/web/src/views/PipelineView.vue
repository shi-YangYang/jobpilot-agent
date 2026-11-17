<script setup lang="ts">
import { labelFor } from '../presentation'
import { ElMessage } from 'element-plus'
import { onMounted, ref, watch } from 'vue'

import { automationApi, type PipelineItem, type TimelineEvent } from '../api/automation'

const items = ref<PipelineItem[]>([])
const query = ref('')
const status = ref('')
const sort = ref<'updated' | 'score'>('updated')
const timeline = ref<TimelineEvent[]>([])
const timelinePositionId = ref<string | null>(null)

const loadError = ref('')

async function load() {
  loadError.value = ''
  try {
    const result = await automationApi.pipeline(query.value, status.value)
    items.value = result.sort((left, right) =>
      sort.value === 'score'
        ? (right.latest_score ?? -1) - (left.latest_score ?? -1)
        : Date.parse(right.updated_at) - Date.parse(left.updated_at),
    )
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '求职进度加载失败。'
  }
}

async function loadTimeline(positionId: string) {
  try {
    timeline.value = await automationApi.timeline(positionId)
    timelinePositionId.value = positionId
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '时间线加载失败。')
  }
}

watch(sort, load)
onMounted(load)
</script>

<template>
  <section class="page-stack">
    <header class="page-heading">
      <div>
        <h1>求职进度</h1>
        <p>跟踪每个岗位的投递、沟通和面试。</p>
      </div>
    </header>
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon
      ><el-button text type="primary" @click="load">重新加载</el-button></el-alert
    >
    <el-card>
      <div class="toolbar">
        <el-input
          v-model="query"
          aria-label="搜索岗位或公司"
          clearable
          placeholder="搜索岗位或公司"
          @keyup.enter="load"
        />
        <el-select
          v-model="status"
          aria-label="筛选投递状态"
          clearable
          placeholder="全部状态"
          @change="load"
        >
          <el-option
            v-for="value in [
              'saved',
              'planned',
              'applied',
              'chatting',
              'interviewing',
              'offered',
              'rejected',
              'closed',
            ]"
            :key="value"
            :label="labelFor(value)"
            :value="value"
          />
        </el-select>
        <el-radio-group v-model="sort"
          ><el-radio-button value="updated">最近更新</el-radio-button
          ><el-radio-button value="score">匹配分</el-radio-button></el-radio-group
        >
      </div>
      <el-table class="pipeline-table" :data="items" empty-text="暂无岗位">
        <el-table-column prop="title" label="岗位" min-width="180" />
        <el-table-column prop="company" label="公司" min-width="140" />
        <el-table-column label="状态" min-width="110"
          ><template #default="scope">{{
            labelFor(scope.row.application_status)
          }}</template></el-table-column
        >
        <el-table-column label="匹配分" width="90"
          ><template #default="scope">{{
            scope.row.latest_score ?? '待评估'
          }}</template></el-table-column
        >
        <el-table-column label="建议" min-width="110"
          ><template #default="scope">{{
            labelFor(scope.row.recommendation)
          }}</template></el-table-column
        >
        <el-table-column label="详情" width="220"
          ><template #default="scope">
            <div class="button-row">
              <router-link :to="`/positions/${scope.row.id}`">查看证据</router-link>
              <el-button link type="primary" @click="loadTimeline(scope.row.id)">时间线</el-button>
            </div></template
          ></el-table-column
        >
      </el-table>
      <div class="pipeline-mobile">
        <el-card v-for="item in items" :key="item.id" shadow="never">
          <div class="card-title">
            <router-link :to="`/positions/${item.id}`"
              ><strong>{{ item.title || '未命名岗位' }}</strong></router-link
            ><el-tag>{{ labelFor(item.application_status) }}</el-tag>
          </div>
          <p class="muted">{{ item.company || '公司信息未知' }}</p>
          <p>匹配分：{{ item.latest_score ?? '待评估' }} · {{ labelFor(item.recommendation) }}</p>
          <div class="button-row">
            <router-link :to="`/positions/${item.id}`">查看证据</router-link
            ><el-button link type="primary" @click="loadTimeline(item.id)">时间线</el-button>
          </div>
        </el-card>
        <el-empty v-if="!items.length && !loadError" description="暂无岗位" />
      </div>
    </el-card>
    <el-card v-if="timelinePositionId">
      <template #header><strong>岗位时间线</strong></template>
      <el-timeline>
        <el-timeline-item
          v-for="event in timeline"
          :key="event.id"
          :timestamp="new Date(event.occurred_at).toLocaleString('zh-CN')"
        >
          <div class="timeline-event">
            <div class="button-row">
              <el-tag>{{ labelFor(event.type) }}</el-tag
              ><el-tag type="info">{{ labelFor(event.status) }}</el-tag>
            </div>
            <b>{{ event.safe_summary }}</b>
            <p v-if="event.actual_content" class="actual-content">
              实际内容：{{ event.actual_content }}
            </p>
            <small v-if="event.evaluation_job_id">评估：{{ event.evaluation_job_id }}</small>
            <small v-if="event.template_id">
              模板：{{ event.template_id }} · 版本 {{ event.template_version ?? '历史未知' }}
            </small>
            <small v-if="event.fact_sources.length">
              事实来源：{{ event.fact_sources.join('、') }}
            </small>
            <details v-if="event.policy_snapshot">
              <summary>查看策略快照</summary>
              <pre>{{ JSON.stringify(event.policy_snapshot, null, 2) }}</pre>
            </details>
          </div>
        </el-timeline-item>
      </el-timeline>
      <el-empty v-if="!timeline.length" description="暂无发现、评估或动作记录" />
    </el-card>
  </section>
</template>
