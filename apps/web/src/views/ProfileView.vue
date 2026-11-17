<script setup lang="ts">
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ElMessage } from 'element-plus'
import { reactive, watch } from 'vue'

import { getProfile, saveProfile, type ProfileWrite } from '../api/client'

const queryClient = useQueryClient()
const form = reactive({
  targetRoles: '',
  skills: '',
  absentSkills: '',
  totalYears: undefined as number | undefined,
  projectName: '',
  projectDescription: '',
  educationSchool: '',
  educationDegree: '',
  locations: '',
  salaryMin: undefined as number | undefined,
  workMode: '',
  rolePreferences: '',
  hardLocation: false,
})

const profile = useQuery({ queryKey: ['profile'], queryFn: getProfile })
watch(
  () => profile.data.value,
  (value) => {
    if (!value) return
    form.targetRoles = (value.target_roles ?? []).map((item) => item.name).join(', ')
    form.skills = (value.skills ?? [])
      .filter((item) => item.status === 'possessed')
      .map((item) => item.name)
      .join(', ')
    form.absentSkills = (value.skills ?? [])
      .filter((item) => item.status === 'not_possessed')
      .map((item) => item.name)
      .join(', ')
    form.totalYears = value.total_years == null ? undefined : Number(value.total_years)
    form.projectName = value.projects?.[0]?.name ?? ''
    form.projectDescription = value.projects?.[0]?.description ?? ''
    form.educationSchool = value.education?.[0]?.school ?? ''
    form.educationDegree = value.education?.[0]?.degree ?? ''
    const locations = value.preferences?.locations?.value
    form.locations = Array.isArray(locations) ? locations.join(', ') : String(locations ?? '')
    form.salaryMin =
      value.preferences?.salary_min?.value == null
        ? undefined
        : Number(value.preferences.salary_min.value)
    form.workMode = String(value.preferences?.work_mode?.value ?? '')
    const rolePreferences = value.preferences?.role_preferences?.value
    form.rolePreferences = Array.isArray(rolePreferences)
      ? rolePreferences.join(', ')
      : String(rolePreferences ?? '')
    form.hardLocation = value.preferences?.locations?.strength === 'hard'
  },
  { immediate: true },
)

function split(value: string) {
  return value
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
}
function buildPayload(): ProfileWrite {
  return {
    target_roles: split(form.targetRoles).map((name) => ({ name, source: 'user' })),
    skills: [
      ...split(form.skills).map((name) => ({
        name,
        status: 'possessed' as const,
        source: 'user' as const,
      })),
      ...split(form.absentSkills).map((name) => ({
        name,
        status: 'not_possessed' as const,
        source: 'user' as const,
      })),
    ],
    total_years: form.totalYears ?? null,
    projects: form.projectName
      ? [
          {
            name: form.projectName,
            description: form.projectDescription,
            technologies: [],
            source: 'user',
          },
        ]
      : [],
    education:
      form.educationSchool || form.educationDegree
        ? [
            {
              school: form.educationSchool,
              degree: form.educationDegree,
              major: '',
              source: 'user',
            },
          ]
        : [],
    preferences: {
      locations: form.locations
        ? {
            value: split(form.locations),
            strength: form.hardLocation ? 'hard' : 'soft',
            source: 'user',
          }
        : null,
      salary_min:
        form.salaryMin == null ? null : { value: form.salaryMin, strength: 'soft', source: 'user' },
      work_mode: form.workMode ? { value: form.workMode, strength: 'soft', source: 'user' } : null,
      role_preferences: form.rolePreferences
        ? { value: split(form.rolePreferences), strength: 'soft', source: 'user' }
        : null,
    },
    field_sources: {
      target_roles: 'user',
      skills: 'user',
      total_years: 'user',
      projects: 'user',
      education: 'user',
      preferences: 'user',
    },
  }
}

const saveMutation = useMutation({
  mutationFn: () => saveProfile(buildPayload()),
  onSuccess: async () => {
    await queryClient.invalidateQueries({ queryKey: ['profile'] })
    ElMessage.success('画像已保存；历史分析不会自动重算。')
  },
  onError: (error) => ElMessage.error(error.message),
})
</script>

<template>
  <section>
    <header class="page-heading">
      <div>
        <h1>我的资料</h1>
        <p class="subtle">空字段保持未知；只填写你能够确认的信息。</p>
      </div>
    </header>
    <el-alert
      v-if="profile.isError.value"
      title="画像加载失败"
      :description="profile.error.value?.message"
      type="error"
      :closable="false"
      ><el-button text @click="profile.refetch()">重新加载</el-button></el-alert
    >
    <el-form v-else label-position="top" class="card" @submit.prevent="saveMutation.mutate()">
      <h2>求职方向与技能</h2>
      <div class="grid-2">
        <el-form-item label="目标岗位"
          ><el-input v-model="form.targetRoles" placeholder="后端工程师, AI 工程师"
        /></el-form-item>
        <el-form-item label="工作年限"
          ><el-input-number
            v-model="form.totalYears"
            :min="0"
            :max="80"
            :precision="1"
            style="width: 100%"
        /></el-form-item>
      </div>
      <div class="grid-2">
        <el-form-item label="已掌握技能"
          ><el-input
            v-model="form.skills"
            type="textarea"
            :rows="3"
            placeholder="Python, FastAPI, PostgreSQL"
        /></el-form-item>
      </div>
      <el-collapse
        ><el-collapse-item title="补充已确认的技能缺项（选填）" name="absent">
          <el-form-item label="明确未掌握技能"
            ><el-input
              v-model="form.absentSkills"
              type="textarea"
              :rows="3"
              placeholder="只有你明确确认时填写"
          /></el-form-item> </el-collapse-item
        ><el-collapse-item title="补充项目经历" name="projects">
          <div class="grid-2">
            <el-form-item label="项目名称"><el-input v-model="form.projectName" /></el-form-item>
            <el-form-item label="项目说明"
              ><el-input v-model="form.projectDescription"
            /></el-form-item>
          </div> </el-collapse-item
        ><el-collapse-item title="补充教育经历" name="education">
          <div class="grid-2">
            <el-form-item label="学校"><el-input v-model="form.educationSchool" /></el-form-item>
            <el-form-item label="学历"><el-input v-model="form.educationDegree" /></el-form-item>
          </div> </el-collapse-item
        ><el-collapse-item title="补充岗位偏好" name="preferences">
          <div class="grid-3">
            <el-form-item label="期望地点"
              ><el-input v-model="form.locations" placeholder="上海, 远程"
            /></el-form-item>
            <el-form-item label="最低期望薪资"
              ><el-input-number v-model="form.salaryMin" :min="0" style="width: 100%"
            /></el-form-item>
            <el-form-item label="工作方式"
              ><el-input v-model="form.workMode" placeholder="远程 / 混合 / 线下"
            /></el-form-item>
          </div>
          <el-form-item label="具体岗位偏好"
            ><el-input v-model="form.rolePreferences" placeholder="例如：偏好平台工程、基础设施" />
          </el-form-item>
          <el-checkbox v-model="form.hardLocation">地点是不可妥协的硬性偏好</el-checkbox>
        </el-collapse-item></el-collapse
      >
      <div class="actions" style="margin-top: 24px">
        <el-button
          native-type="submit"
          type="primary"
          size="large"
          :loading="saveMutation.isPending.value"
          :disabled="profile.isLoading.value"
          >保存资料</el-button
        >
      </div>
    </el-form>
  </section>
</template>
