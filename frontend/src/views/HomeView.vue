<script setup lang="ts">
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ElMessage } from 'element-plus'
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import { createEvaluation, getPositions } from '../api/client'

const router = useRouter()
const queryClient = useQueryClient()
const showCreate = ref(false)
const jdText = ref('')
const statusFilter = ref('')

const positions = useQuery({
  queryKey: ['positions', statusFilter],
  queryFn: () => getPositions(statusFilter.value || undefined),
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

const statusOptions = [
  ['', '全部状态'],
  ['saved', '已保存'],
  ['planned', '计划投递'],
  ['applied', '已投递'],
  ['chatting', '沟通中'],
  ['interviewing', '面试中'],
  ['offered', '已获 Offer'],
  ['rejected', '已拒绝'],
  ['withdrawn', '已放弃'],
  ['closed', '岗位关闭'],
]
</script>

<template>
  <section>
    <header class="page-heading">
      <div>
        <h1>岗位评估</h1>
        <p class="subtle">保存 JD，用证据判断匹配、冲突和未知信息。</p>
      </div>
      <el-button type="primary" size="large" @click="showCreate = true">分析新岗位</el-button>
    </header>

    <div class="card">
      <div class="toolbar">
        <span>筛选：</span>
        <el-select v-model="statusFilter" style="width: 180px">
          <el-option
            v-for="item in statusOptions"
            :key="item[0]"
            :label="item[1]"
            :value="item[0]"
          />
        </el-select>
      </div>
      <div v-if="positions.isLoading.value" class="empty"><el-skeleton :rows="4" animated /></div>
      <div v-else-if="!positions.data.value?.items.length" class="empty">
        <p>还没有岗位记录。</p>
        <el-button type="primary" @click="showCreate = true">粘贴第一份 JD</el-button>
      </div>
      <div v-else>
        <router-link
          v-for="position in positions.data.value.items"
          :key="position.id"
          class="position-row"
          :to="`/positions/${position.id}`"
        >
          <div>
            <div class="position-title">{{ position.title || '正在解析岗位' }}</div>
            <div class="meta">
              {{
                [position.company, position.location].filter(Boolean).join(' · ') || '等待分析信息'
              }}
            </div>
          </div>
          <span class="status-word">{{ position.application_status }}</span>
        </router-link>
      </div>
    </div>

    <el-dialog v-model="showCreate" title="粘贴职位描述" width="min(720px, 94vw)">
      <p class="subtle" style="margin-bottom: 14px">
        请保留岗位名称、职责、要求、地点和薪资等原文。
      </p>
      <el-input
        v-model="jdText"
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
          >创建评估</el-button
        >
      </template>
    </el-dialog>
  </section>
</template>
