<script setup lang="ts">
import { labelFor } from '../presentation'
import { ElMessage } from 'element-plus'
import { computed, onMounted, ref } from 'vue'

import { automationApi, type CalendarAgendaItem } from '../api/automation'

const events = ref<CalendarAgendaItem[]>([])
const mode = ref<'month' | 'week' | 'list'>('list')
const baseDate = ref(new Date())

const grouped = computed(() => {
  const result = new Map<string, CalendarAgendaItem[]>()
  const upcoming = events.value
    .filter(
      (event) =>
        event.status === 'pending' ||
        !event.start_at ||
        new Date(event.start_at).getTime() >= Date.now() - 86400000,
    )
    .sort((a, b) => (a.start_at ?? '').localeCompare(b.start_at ?? ''))
  for (const event of upcoming) {
    const key = event.start_at ? new Date(event.start_at).toLocaleDateString('zh-CN') : '时间待确认'
    result.set(key, [...(result.get(key) ?? []), event])
  }
  return [...result.entries()]
})

const weekDays = computed(() => {
  const start = new Date(baseDate.value)
  const day = start.getDay() || 7
  start.setDate(start.getDate() - day + 1)
  start.setHours(0, 0, 0, 0)
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    return { date, events: eventsForDate(date) }
  })
})

function eventsForDate(date: Date) {
  const key = date.toLocaleDateString('zh-CN')
  return events.value.filter(
    (event) => event.start_at && new Date(event.start_at).toLocaleDateString('zh-CN') === key,
  )
}

function itemTitle(event: CalendarAgendaItem) {
  if (event.source === 'follow_up') return '48 小时单次跟进'
  if (event.source === 'user_task') return `待办：${labelFor(event.kind)}`
  if (event.kind === 'interview_change') return '面试变更请求'
  if (event.kind === 'interview_cancel') return '面试取消请求'
  return '面试'
}

function localTime(value: string | null) {
  if (!value) return '时间待确认'
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full', timeStyle: 'short' }).format(
    new Date(value),
  )
}

async function load() {
  events.value = await automationApi.calendarAgenda()
  const firstDated = events.value.find((event) => event.start_at)
  if (firstDated?.start_at) baseDate.value = new Date(firstDated.start_at)
}

async function confirm(event: CalendarAgendaItem) {
  await automationApi.confirmCalendar(event.id.replace(/^calendar:/, ''))
  ElMessage.success('日程已由你确认；原始证据仍保留')
  await load()
}

onMounted(load)
</script>

<template>
  <section class="page-stack">
    <header class="page-heading">
      <div>
        <h1>日程</h1>
        <p>面试、跟进与待办，按本地时间显示。</p>
      </div>
      <el-radio-group v-model="mode"
        ><el-radio-button value="month">月</el-radio-button
        ><el-radio-button value="week">周</el-radio-button
        ><el-radio-button value="list">近期</el-radio-button></el-radio-group
      >
    </header>
    <el-alert
      v-if="events.some((event) => event.conflict)"
      title="检测到日程冲突，确认前不会回复招聘者"
      type="warning"
      show-icon
      :closable="false"
    />
    <el-card v-if="mode === 'month'" class="calendar-month">
      <template #header><strong>月视图</strong></template>
      <el-calendar v-model="baseDate">
        <template #date-cell="{ data }">
          <b>{{ data.day.split('-').at(-1) }}</b>
          <div v-for="event in eventsForDate(data.date)" :key="event.id" class="month-item">
            {{ itemTitle(event) }} · {{ labelFor(event.status) }}
          </div>
        </template>
      </el-calendar>
    </el-card>
    <el-card v-else-if="mode === 'week'">
      <template #header><strong>周视图</strong></template>
      <div class="calendar-week">
        <div v-for="day in weekDays" :key="day.date.toISOString()" class="week-day">
          <b>{{ day.date.toLocaleDateString('zh-CN', { weekday: 'short', day: 'numeric' }) }}</b>
          <div v-for="event in day.events" :key="event.id" class="month-item">
            {{ itemTitle(event) }}<small>{{ localTime(event.start_at) }}</small>
          </div>
          <small v-if="!day.events.length">无安排</small>
        </div>
      </div>
    </el-card>
    <el-card v-for="[day, values] in mode === 'list' ? grouped : []" :key="day">
      <template #header
        ><strong>近期安排 · {{ day }}</strong></template
      >
      <div v-for="event in values" :key="event.id" class="calendar-row">
        <div>
          <el-tag :type="event.status === 'confirmed' ? 'success' : 'warning'">{{
            labelFor(event.status)
          }}</el-tag
          ><b>{{ itemTitle(event) }}</b>
          <p>{{ localTime(event.start_at) }}</p>
          <small v-if="event.conflict">与现有日程冲突</small>
        </div>
        <el-button
          v-if="event.source === 'calendar' && event.status === 'pending'"
          type="primary"
          @click="confirm(event)"
          >由我确认</el-button
        >
        <router-link v-else-if="event.source === 'user_task'" to="/automation/conversations"
          >处理待办</router-link
        >
      </div>
    </el-card>
    <el-empty v-if="!events.length" description="暂无面试、跟进或待办" />
  </section>
</template>
