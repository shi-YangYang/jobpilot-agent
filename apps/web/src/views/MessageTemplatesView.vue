<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { automationApi, type MessageTemplate } from '../api/automation'
import { labelFor } from '../presentation'
const templates = ref<MessageTemplate[]>([])
const busy = ref(false)
const error = ref('')
const templateDraft = reactive({ name: '', body: '', tone: '专业简洁', forbidden_terms: '' })
async function load() {
  busy.value = true
  error.value = ''
  try {
    templates.value = await automationApi.templates()
  } catch {
    error.value = '消息模板加载失败，请重试。'
  } finally {
    busy.value = false
  }
}
async function addTemplate() {
  busy.value = true
  try {
    const created = await automationApi.createTemplate({
      kind: 'outreach',
      name: templateDraft.name,
      body: templateDraft.body,
      tone: templateDraft.tone,
      forbidden_terms: templateDraft.forbidden_terms
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      approved: true,
      enabled: true,
    })
    templates.value.push(created)
    templateDraft.name = ''
    templateDraft.body = ''
    ElMessage.success('消息模板已批准')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '创建失败。')
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>
<template>
  <section class="page-stack">
    <header class="page-heading"><h1>消息模板</h1></header>
    <el-alert v-if="error" :title="error" type="error" :closable="false"
      ><el-button @click="load">重试</el-button></el-alert
    >

    <el-card>
      <template #header><strong>首条消息模板</strong></template>
      <el-form :disabled="busy" label-position="top" class="settings-grid">
        <el-form-item label="模板名"
          ><el-input v-model="templateDraft.name" placeholder="专业简洁版"
        /></el-form-item>
        <el-form-item label="模板正文" class="wide"
          ><el-input
            v-model="templateDraft.body"
            type="textarea"
            :rows="4"
            placeholder="你好，我关注到贵司的……"
        /></el-form-item>
        <el-form-item label="禁用表达"
          ><el-input v-model="templateDraft.forbidden_terms" placeholder="保证入职, 随时到岗"
        /></el-form-item>
        <div class="wide">
          <el-button
            type="primary"
            :disabled="!templateDraft.name || !templateDraft.body"
            @click="addTemplate"
            >批准并启用</el-button
          >
        </div>
      </el-form>
      <div v-for="template in templates" :key="template.id" class="list-row">
        <div>
          <b>{{ template.name }}</b
          ><small>{{ labelFor(template.kind) }}</small>
        </div>
        <el-tag :type="template.approved ? 'success' : 'warning'">{{
          template.approved ? '已批准' : '待批准'
        }}</el-tag>
      </div>
    </el-card>
  </section>
</template>
