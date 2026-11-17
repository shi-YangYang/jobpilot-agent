<script setup lang="ts">
import { labelFor, applicationStages, positionStageLabel } from '../presentation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ElMessage } from 'element-plus'
import { ref, watch, computed } from 'vue'
import { useRouter, useRoute } from 'vue-router'

import { createEvaluation, getPositions } from '../api/client'

import StatsView from './StatsView.vue'
const route = useRoute()
const router = useRouter()
const tab = computed({
  get: () => String(route.query.tab ?? 'favorites'),
  set: (value) => {
    void router.replace({ query: { ...route.query, tab: value } })
  },
})
const search = ref(String(route.query.query ?? ''))
const page = ref(1)
watch([tab, search], () => {
  page.value = 1
})
const queryClient = useQueryClient()
const showCreate = ref(false)
const jdText = ref('')
const statusFilter = ref('')
watch(statusFilter, () => {
  page.value = 1
})

const unknownPositions = useQuery({
  queryKey: ['positions', 'unknown-count'],
  queryFn: () => getPositions(undefined, 'unknown'),
})
const positions = useQuery({
  queryKey: ['positions', statusFilter, tab, search, page],
  queryFn: () =>
    getPositions(
      undefined,
      tab.value === 'stats' ? undefined : (tab.value as 'favorites'),
      tab.value === 'applications' ? (statusFilter.value as 'applied') || undefined : undefined,
      search.value,
      page.value,
    ),
})

const createMutation = useMutation({
  mutationFn: () => createEvaluation(jdText.value),
  onSuccess: async (accepted) => {
    showCreate.value = false
    jdText.value = ''
    await queryClient.invalidateQueries({ queryKey: ['positions'] })
    await router.push(`/positions/${accepted.position_id}`)
  },
  onError: (error) => ElMessage.error(error.message),
})

const statusOptions = [['', '全部阶段'], ...applicationStages]
</script>

<template>
  <section>
    <header class="page-heading">
      <div>
        <h1>岗位</h1>
      </div>
      <el-button type="primary" size="large" @click="showCreate = true">添加岗位</el-button>
    </header>

    <el-tabs v-model="tab"
      ><el-tab-pane label="收藏" name="favorites" /><el-tab-pane
        label="投递"
        name="applications" /><el-tab-pane label="归档" name="archived" /><el-tab-pane
        v-if="tab === 'unknown' || (unknownPositions.data.value?.total ?? 0) > 0"
        label="待核对"
        name="unknown" /><el-tab-pane label="统计" name="stats"
    /></el-tabs>
    <StatsView v-if="tab === 'stats'" />
    <div v-else class="card">
      <div class="toolbar">
        <el-input
          v-model="search"
          aria-label="搜索岗位或公司"
          placeholder="搜索岗位或公司"
          clearable
        />
        <el-select
          v-if="tab === 'applications'"
          v-model="statusFilter"
          aria-label="筛选岗位状态"
          placeholder="全部状态"
          style="width: 180px"
        >
          <el-option
            v-for="item in statusOptions"
            :key="item[0]"
            :label="item[1]"
            :value="item[0]"
          />
        </el-select>
      </div>
      <div v-if="positions.isLoading.value" class="empty"><el-skeleton :rows="4" animated /></div>
      <el-result
        v-else-if="positions.isError.value"
        icon="error"
        title="岗位加载失败"
        :sub-title="positions.error.value?.message"
      >
        <template #extra><el-button @click="positions.refetch()">重新加载</el-button></template>
      </el-result>
      <el-empty v-else-if="!positions.data.value?.items.length" description="暂无岗位" />
      <div v-else>
        <router-link
          v-for="position in positions.data.value?.items"
          :key="position.id"
          class="position-row"
          :to="`/positions/${position.id}`"
        >
          <div>
            <div class="position-title">{{ position.title || '未命名岗位' }}</div>
            <div class="meta">
              {{
                [position.company, position.location].filter(Boolean).join(' · ') ||
                '暂无公司与地点信息'
              }}
            </div>
          </div>
          <span v-if="position.latest_score != null" class="meta"
            >{{ position.latest_score }} 分 ·
            {{ labelFor(position.recommendation ?? 'unknown') }}</span
          >
          <span v-if="tab !== 'favorites'" class="status-word">{{
            positionStageLabel(position.application_status)
          }}</span>
        </router-link>
      </div>
    </div>

    <el-pagination
      v-if="tab !== 'stats' && (positions.data.value?.total ?? 0) > 20"
      v-model:current-page="page"
      :total="positions.data.value?.total ?? 0"
      :page-size="20"
      layout="prev, pager, next"
    />
    <el-dialog v-model="showCreate" title="粘贴职位描述" width="min(720px, 94vw)">
      <p class="subtle" style="margin-bottom: 14px">
        请保留岗位名称、职责、要求、地点和薪资等原文。
      </p>
      <el-input
        v-model="jdText"
        aria-label="职位描述"
        type="textarea"
        :rows="14"
        maxlength="30000"
        show-word-limit
        placeholder="岗位：后端工程师&#10;职责：...&#10;任职要求：..."
      />
      <template #footer>
        <el-button @click="showCreate = false">取消</el-button>
        <el-button
          type="primary"
          :loading="createMutation.isPending.value"
          :disabled="createMutation.isPending.value || !jdText.trim()"
          @click="createMutation.mutate()"
          >开始分析</el-button
        >
      </template>
    </el-dialog>
  </section>
</template>
