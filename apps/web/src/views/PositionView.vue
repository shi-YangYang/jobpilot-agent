<script setup lang="ts">
import { labelFor, applicationStages, positionStageLabel } from '../presentation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import {
  archivePosition,
  restorePosition,
  deletePosition,
  getPosition,
  patchTracking,
  reevaluate,
  retryJob,
  saveCorrection,
  type TrackingPatch,
} from '../api/client'

import { automationApi, type TimelineEvent } from '../api/automation'
const timeline = ref<TimelineEvent[]>([])
async function loadTimeline() {
  try {
    timeline.value = await automationApi.timeline(props.id)
  } catch (e) {
    ElMessage.error((e as Error).message)
  }
}
const props = defineProps<{ id: string }>()
const router = useRouter()
const queryClient = useQueryClient()
const showOriginal = ref(false)
const restoreOpen = ref(false)
const restoreTo = ref<'saved' | 'applied' | 'interviewing' | 'offered' | 'rejected'>('saved')
async function changeStage(value: string) {
  try {
    await patchTracking(props.id, {
      application_status: value as TrackingPatch['application_status'],
    })
    await refresh()
  } catch (e) {
    ElMessage.error((e as Error).message)
  }
}
async function archive() {
  await archivePosition(props.id)
  await refresh()
}
async function restore() {
  if (!position.data.value?.archived_from_status && !restoreOpen.value) {
    restoreOpen.value = true
    return
  }
  await restorePosition(props.id, restoreOpen.value ? restoreTo.value : undefined)
  restoreOpen.value = false
  await refresh()
}
const activeSection = ref('evaluation')
const showCorrection = ref(false)
const correction = reactive({ targetPath: 'parsed_job.title', correctedValue: '' })
const tracking = reactive({
  application_status: 'saved',
  interview_stage: '',
  last_contact_at: '',
  next_action: '',
  follow_up_at: '',
})
const originalTracking = reactive({ ...tracking })

function toLocalDateTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part: number) => part.toString().padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toUtcDateTime(value: string): string | null {
  return value ? new Date(value).toISOString() : null
}

const position = useQuery({
  queryKey: ['position', props.id],
  queryFn: () => getPosition(props.id),
  refetchInterval: (query) => {
    const data = query.state.data
    return data?.jobs.some((job) => job.status === 'queued' || job.status === 'running')
      ? 800
      : false
  },
})

watch(
  () => position.data.value,
  (value) => {
    if (!value) return
    const loaded = {
      application_status: value.application_status,
      interview_stage: value.interview_stage ?? '',
      last_contact_at: toLocalDateTime(value.last_contact_at),
      next_action: value.next_action ?? '',
      follow_up_at: toLocalDateTime(value.follow_up_at),
    }
    Object.assign(tracking, loaded)
    Object.assign(originalTracking, loaded)
  },
  { immediate: true },
)

const latestJob = computed(() => position.data.value?.jobs[0])
const latestResult = computed(() => latestJob.value?.result)
const succeededJob = computed(() =>
  position.data.value?.jobs.find((job) => job.status === 'succeeded'),
)

const statusLabel: Record<string, string> = {
  queued: '排队中',
  running: '分析中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  matched: '匹配',
  missing: '明确缺失',
  conflict: '偏好冲突',
  unknown: '信息未知',
  recommend: '建议投递',
  caution: '谨慎评估',
  skip: '建议跳过',
}

function readable(value: unknown): string {
  if (value == null) return '未知'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString()
  }
  if (typeof value === 'object') return JSON.stringify(value) || '未知'
  return '不可显示'
}

async function refresh() {
  await queryClient.invalidateQueries({ queryKey: ['position', props.id] })
  await queryClient.invalidateQueries({ queryKey: ['positions'] })
}

const retryMutation = useMutation({
  mutationFn: () => retryJob(latestJob.value!.id),
  onSuccess: refresh,
  onError: (error) => ElMessage.error(error.message),
})
const reevaluateMutation = useMutation({
  mutationFn: () => reevaluate(props.id),
  onSuccess: async () => {
    await refresh()
    ElMessage.success('已创建新的评估尝试。')
  },
  onError: (error) => ElMessage.error(error.message),
})

function buildTrackingPatch(): TrackingPatch {
  const changes: TrackingPatch = {}
  if (tracking.application_status !== originalTracking.application_status) {
    changes.application_status = tracking.application_status as TrackingPatch['application_status']
  }
  if (tracking.interview_stage !== originalTracking.interview_stage) {
    changes.interview_stage = tracking.interview_stage || null
  }
  if (tracking.last_contact_at !== originalTracking.last_contact_at) {
    changes.last_contact_at = toUtcDateTime(tracking.last_contact_at)
  }
  if (tracking.next_action !== originalTracking.next_action) {
    changes.next_action = tracking.next_action || null
  }
  if (tracking.follow_up_at !== originalTracking.follow_up_at) {
    changes.follow_up_at = toUtcDateTime(tracking.follow_up_at)
  }
  return changes
}

const hasTrackingChanges = computed(() => Object.keys(buildTrackingPatch()).length > 0)
const trackingMutation = useMutation({
  mutationFn: () => patchTracking(props.id, buildTrackingPatch()),
  onSuccess: async () => {
    await refresh()
    ElMessage.success('求职进度已更新。')
  },
  onError: (error) => ElMessage.error(error.message),
})
const correctionMutation = useMutation({
  mutationFn: () =>
    saveCorrection(props.id, {
      source_job_id: succeededJob.value!.id,
      target_path: correction.targetPath,
      original_value: null,
      corrected_value: correction.correctedValue,
    }),
  onSuccess: async () => {
    showCorrection.value = false
    await refresh()
    ElMessage.success('修正已保存；点击重新评估后才会作为新输入。')
  },
  onError: (error) => ElMessage.error(error.message),
})

async function remove() {
  try {
    await ElMessageBox.confirm(
      '将删除 JD 原文、全部评估、修正和工作流记录，且无法撤销。用户画像不会受影响。',
      '确认删除岗位',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
    )
    await deletePosition(props.id)
    await queryClient.invalidateQueries({ queryKey: ['positions'] })
    await router.push('/')
    ElMessage.success('岗位已删除。')
  } catch (error) {
    if (error instanceof Error && error.message !== 'cancel') ElMessage.error(error.message)
  }
}
</script>

<template>
  <section v-if="position.isLoading.value">
    <div class="card"><el-skeleton :rows="10" animated /></div>
  </section>
  <section v-else-if="position.isError.value">
    <el-result icon="error" title="岗位加载失败" :sub-title="position.error.value?.message"
      ><template #extra
        ><el-button @click="position.refetch()">重新加载</el-button></template
      ></el-result
    >
  </section>
  <section v-else-if="position.data.value">
    <header class="page-heading">
      <div>
        <h1>{{ position.data.value.title || '岗位评估' }}</h1>
        <p class="subtle">
          {{
            [position.data.value.company, position.data.value.location]
              .filter(Boolean)
              .join(' · ') || '结构化信息等待生成'
          }}
        </p>
      </div>
      <div class="actions">
        <el-button @click="showOriginal = true">查看 JD 原文</el-button>
      </div>
    </header>

    <div class="card toolbar">
      <strong>{{ positionStageLabel(position.data.value.application_status) }}</strong>
      <el-select
        v-if="position.data.value.list_scope !== 'archived'"
        :model-value="position.data.value.application_stage || ''"
        placeholder="标记投递进度"
        aria-label="投递阶段"
        @change="changeStage"
      >
        <el-option
          v-for="[value, title] in applicationStages"
          :key="value"
          :value="value"
          :label="title"
        />
      </el-select>
      <el-button v-if="position.data.value.list_scope === 'archived'" @click="restore"
        >恢复</el-button
      >
      <el-button v-else @click="archive">归档</el-button>
      <router-link :to="{ path: '/automation/conversations', query: { position_id: id } }"
        >查看消息</router-link
      >
    </div>
    <el-dialog v-model="restoreOpen" title="选择恢复后的进度" width="min(420px, 94vw)">
      <p>这条历史记录没有归档前进度，请明确选择。</p>
      <el-select v-model="restoreTo"
        ><el-option label="收藏（未投递）" value="saved" /><el-option
          v-for="[value, title] in applicationStages"
          :key="value"
          :value="value"
          :label="title"
      /></el-select>
      <template #footer><el-button type="primary" @click="restore">恢复</el-button></template>
    </el-dialog>
    <div v-if="!latestJob" class="card">
      <h2>岗位尚未评估</h2>
      <p class="subtle">完成岗位评估后，才能判断是否符合联系条件。</p>
      <div class="actions" style="margin-top: 16px">
        <el-button
          type="primary"
          :loading="reevaluateMutation.isPending.value"
          @click="reevaluateMutation.mutate()"
          >开始评估</el-button
        >
      </div>
    </div>

    <div v-if="latestJob?.status === 'queued' || latestJob?.status === 'running'" class="card">
      <h2>{{ statusLabel[latestJob.status] }}</h2>
      <el-progress
        :percentage="latestJob.status === 'queued' ? 20 : 65"
        :indeterminate="latestJob.status === 'running'"
      />
      <p class="subtle" style="margin-top: 12px">
        当前阶段：{{ labelFor(latestJob.progress_stage) }}，结果将自动更新。
      </p>
    </div>
    <div v-else-if="latestJob?.status === 'failed'" class="card">
      <h2>评估失败</h2>
      <div class="error-box">{{ latestJob.error_summary || '评估未成功，请稍后重试。' }}</div>
      <div class="actions" style="margin-top: 16px">
        <el-button
          type="primary"
          :loading="retryMutation.isPending.value"
          @click="retryMutation.mutate()"
          >重试为新任务</el-button
        ><span class="subtle">原失败尝试将保留。</span>
      </div>
    </div>

    <div v-if="latestResult" class="card" aria-label="投递建议">
      <h2>{{ statusLabel[latestResult.recommendation] }}</h2>
      <ul v-if="latestResult.reasons.length" class="decision-reasons">
        <li v-for="reason in latestResult.reasons" :key="reason">{{ reason }}</li>
      </ul>
      <p v-else class="subtle">这次评估没有提供主要理由，请展开来源证据核对后再决定。</p>
      <p v-if="Number(latestResult.evidence_coverage) < 0.5" class="warning-box">
        当前依据不足，请先补充信息；这不代表能力不足。
      </p>
    </div>
    <div class="card" aria-label="当前进展与下一步">
      <div class="grid-2">
        <div>
          <h2>当前进展</h2>
          <p>{{ positionStageLabel(position.data.value.application_status) }}</p>
          <p
            v-if="
              position.data.value.application_stage === 'interviewing' &&
              position.data.value.interview_stage
            "
          >
            {{ position.data.value.interview_stage }}
          </p>
        </div>
        <div>
          <h2>下一步</h2>
          <p v-if="position.data.value.next_action">{{ position.data.value.next_action }}</p>
          <p v-else class="subtle">尚未记录下一步</p>
          <el-button v-if="position.data.value.list_scope === 'archived'" @click="restore"
            >恢复岗位</el-button
          >
          <el-button
            v-else-if="['saved', 'planned'].includes(position.data.value.application_status)"
            @click="showOriginal = true"
            >查看岗位要求</el-button
          >
          <router-link
            v-else-if="position.data.value.application_stage === 'interviewing'"
            to="/automation/calendar"
            >查看面试日程</router-link
          >
          <router-link
            v-else-if="position.data.value.application_stage === 'applied'"
            :to="{ path: '/automation/conversations', query: { position_id: id } }"
            >查看岗位消息</router-link
          >
          <el-button text @click="activeSection = 'tracking'">{{
            position.data.value.next_action ? '编辑下一步' : '记录下一步'
          }}</el-button>
        </div>
      </div>
    </div>
    <el-tabs
      v-model="activeSection"
      class="position-tabs"
      @tab-change="activeSection === 'history' && loadTimeline()"
    >
      <el-tab-pane label="评估结果" name="evaluation">
        <template v-if="latestResult">
          <el-collapse class="card detail-fold"
            ><el-collapse-item title="评分与评估依据" name="metrics">
              <dl class="grid-3">
                <div>
                  <dt>匹配分（不是录用概率）</dt>
                  <dd>{{ latestResult.total_score }}</dd>
                </div>
                <div>
                  <dt>证据覆盖率</dt>
                  <dd>{{ Math.round(Number(latestResult.evidence_coverage) * 100) }}%</dd>
                </div>
                <div>
                  <dt>置信度</dt>
                  <dd>{{ Math.round(Number(latestResult.confidence) * 100) }}%</dd>
                </div>
              </dl>
              <p class="subtle">未知信息不会按零分处理。</p>
            </el-collapse-item></el-collapse
          >
          <el-collapse class="card detail-fold"
            ><el-collapse-item title="岗位解析与原文证据" name="parsed">
              <div class="grid-2">
                <div v-for="(field, key) in latestResult.parsed_job" :key="key">
                  <strong>{{ labelFor(key) }}</strong>
                  <div>{{ field.status === 'unknown' ? '未知' : readable(field.value) }}</div>
                  <div v-if="field.evidence?.[0]" class="quote">
                    JD：“{{ field.evidence[0].quote }}”
                  </div>
                </div>
              </div>
            </el-collapse-item></el-collapse
          >

          <div class="card">
            <el-collapse
              ><el-collapse-item title="查看匹配、缺失、冲突与未知的证据" name="evidence">
                <div class="stack">
                  <article
                    v-for="(item, index) in latestResult.evidence_items"
                    :key="index"
                    class="evidence-item"
                    :class="item.status"
                  >
                    <div class="actions">
                      <strong>{{ item.requirement }}</strong
                      ><span class="status-word">{{ statusLabel[item.status] }}</span
                      ><span class="meta">{{ labelFor(item.dimension) }}</span>
                    </div>
                    <div class="quote">JD：“{{ item.jd_evidence.quote }}”</div>
                    <div v-if="item.profile_evidence" class="quote">
                      画像：“{{ item.profile_evidence.quote }}”
                    </div>
                    <div v-else class="quote">画像：信息未知，尚无足够证据</div>
                  </article>
                </div>
              </el-collapse-item></el-collapse
            >
          </div>

          <div class="grid-2">
            <div class="card">
              <h2>主要差距</h2>
              <ul>
                <li v-for="gap in latestResult.gaps" :key="gap">{{ gap }}</li>
                <li v-if="!latestResult.gaps.length">没有明确的能力缺失证据</li>
              </ul>
              <h3>硬性冲突</h3>
              <ul>
                <li v-for="conflict in latestResult.hard_conflicts" :key="conflict">
                  {{ conflict }}
                </li>
                <li v-if="!latestResult.hard_conflicts.length">没有已确认冲突</li>
              </ul>
            </div>
            <div class="card">
              <h2>建议补充</h2>
              <ul>
                <li v-for="request in latestResult.requested_information" :key="request">
                  {{ request }}
                </li>
                <li v-if="!latestResult.requested_information.length">暂无需要补充的信息</li>
              </ul>
            </div>
          </div>
        </template>
        <el-empty v-else description="评估完成后将显示结果" />
      </el-tab-pane>
      <el-tab-pane label="备注与提醒" name="tracking">
        <div class="card">
          <h2>备注与提醒</h2>
          <el-form label-position="top">
            <div class="grid-2">
              <el-form-item
                v-if="position.data.value.application_stage === 'interviewing'"
                label="面试轮次"
                ><el-input v-model="tracking.interview_stage" placeholder="例如：技术一面"
              /></el-form-item>
              <el-form-item label="最近联系时间"
                ><el-date-picker
                  v-model="tracking.last_contact_at"
                  type="datetime"
                  format="YYYY-MM-DD HH:mm"
                  value-format="YYYY-MM-DDTHH:mm"
                  placeholder="选择最近联系时间"
                  style="width: 100%"
              /></el-form-item>
              <el-form-item label="下一步行动"
                ><el-input v-model="tracking.next_action" placeholder="例如：准备系统设计题"
              /></el-form-item>
              <el-form-item label="跟进时间"
                ><el-date-picker
                  v-model="tracking.follow_up_at"
                  type="datetime"
                  format="YYYY-MM-DD HH:mm"
                  value-format="YYYY-MM-DDTHH:mm"
                  placeholder="选择跟进时间"
                  style="width: 100%"
              /></el-form-item>
            </div>
            <el-button
              type="primary"
              :loading="trackingMutation.isPending.value"
              :disabled="!hasTrackingChanges"
              @click="trackingMutation.mutate()"
              >保存进度</el-button
            >
          </el-form>
        </div>

        <div v-if="succeededJob" class="card">
          <h2>修正与重新评估</h2>
          <p class="subtle">保存修正后，需重新评估才会生效。历史结果会保留。</p>
          <div class="actions" style="margin-top: 16px">
            <el-button @click="showCorrection = true">保存人工修正</el-button
            ><el-button
              type="primary"
              :loading="reevaluateMutation.isPending.value"
              @click="reevaluateMutation.mutate()"
              >重新评估</el-button
            >
          </div>
          <p v-if="position.data.value.corrections.length" class="meta">
            已保存 {{ position.data.value.corrections.length }} 项人工修正。
          </p>
        </div>
      </el-tab-pane>
      <el-tab-pane label="面试准备" name="interview">
        <template v-if="latestResult">
          <div class="card">
            <h2>面试准备</h2>
            <el-collapse>
              <el-collapse-item
                v-for="(question, index) in latestResult.interview_prep"
                :key="index"
                :title="`${question.group} · ${question.question}`"
                :name="index"
              >
                <p><strong>对应要求：</strong>{{ question.requirement }}</p>
                <p>{{ question.answer_guidance }}</p>
                <el-tag :type="question.evidence_available ? 'success' : 'warning'">{{
                  question.evidence_available ? '画像有证据' : '需要补充真实经历'
                }}</el-tag>
              </el-collapse-item>
            </el-collapse>
          </div>
        </template>
        <el-empty v-else description="评估完成后将生成面试建议" />
      </el-tab-pane>
      <el-tab-pane label="历史" name="history">
        <div class="card">
          <h2>岗位动态</h2>
          <el-timeline
            ><el-timeline-item
              v-for="item in timeline"
              :key="item.id"
              :timestamp="new Date(item.occurred_at).toLocaleString('zh-CN')"
              ><strong>{{ labelFor(item.type) }} · {{ labelFor(item.status) }}</strong>
              <p>{{ item.safe_summary }}</p>
              <details v-if="item.actual_content">
                <summary>查看内容</summary>
                {{ item.actual_content }}
              </details></el-timeline-item
            ></el-timeline
          >
        </div>
        <div class="card">
          <h2>评估历史与用量</h2>
          <el-timeline
            ><el-timeline-item
              v-for="job in position.data.value.jobs"
              :key="job.id"
              :timestamp="new Date(job.queued_at).toLocaleString()"
              ><strong>{{ statusLabel[job.status] }}</strong> · {{ job.scoring_version
              }}<span v-if="job.previous_job_id"> · 重试/重新评估</span>
              <div class="meta">
                排队 {{ job.queue_ms ?? '-' }} ms · 执行 {{ job.execution_ms ?? '-' }} ms · 重试等待
                {{ job.retry_ms }} ms
              </div>
              <div class="meta">
                {{ job.provider === 'fake' ? '本地规则' : `${job.provider} / ${job.model}` }} · 输入 {{ job.input_tokens }} tokens · 输出
                {{ job.output_tokens }} tokens · {{ job.provider_requests }} 次请求 · 估算费用 $
                {{ job.estimated_cost_usd ?? '未配置' }}
              </div></el-timeline-item
            ></el-timeline
          >
        </div>
      </el-tab-pane>
    </el-tabs>
    <div class="actions"><el-button type="danger" text @click="remove">删除岗位</el-button></div>
    <el-dialog v-model="showOriginal" title="JD 原文" width="min(760px, 94vw)"
      ><div class="jd-original">{{ position.data.value.jd_text }}</div></el-dialog
    >
    <el-dialog v-model="showCorrection" title="保存人工修正" width="min(620px, 94vw)">
      <el-form label-position="top"
        ><el-form-item label="修正目标"
          ><el-select v-model="correction.targetPath" style="width: 100%"
            ><el-option label="岗位名称" value="parsed_job.title" /><el-option
              label="公司"
              value="parsed_job.company" /><el-option
              label="地点"
              value="parsed_job.location" /><el-option
              label="第一项匹配状态"
              value="evidence_items.0.status" /></el-select></el-form-item
        ><el-form-item label="修正值"><el-input v-model="correction.correctedValue" /></el-form-item
      ></el-form>
      <template #footer
        ><el-button @click="showCorrection = false">取消</el-button
        ><el-button
          type="primary"
          :loading="correctionMutation.isPending.value"
          :disabled="!correction.correctedValue"
          @click="correctionMutation.mutate()"
          >保存修正</el-button
        ></template
      >
    </el-dialog>
  </section>
</template>
