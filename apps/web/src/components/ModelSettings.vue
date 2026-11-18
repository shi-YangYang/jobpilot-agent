<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import createClient from 'openapi-fetch'
import type { components, paths } from '../api/schema'
const api = createClient<paths>({
  baseUrl: import.meta.env.MODE === 'test' ? 'http://localhost' : '',
})
const form = reactive<components['schemas']['ModelWrite']>({
  provider: 'fake',
  base_url: '',
  model: '',
  api_key: '',
  clear_key: false,
})
const editable = ref(false)
const configured = ref(false)
const savedAddress = ref('')
const loading = ref(true)
const busy = ref<'models' | 'test' | 'save' | ''>('')
const restart = ref(false)
const message = ref('')
const models = ref<string[]>([])
const canReuseKey = computed(
  () => configured.value && form.base_url?.trim().replace(/\/+$/, '') === savedAddress.value,
)
let version = 0
watch(
  () => [form.provider, form.base_url, form.api_key, form.clear_key],
  () => {
    models.value = []
    message.value = ''
    version++
  },
  { flush: 'sync' },
)
watch(
  () => form.model,
  () => {
    message.value = ''
    version++
  },
  { flush: 'sync' },
)
onMounted(async () => {
  try {
    const { data, error } = await api.GET('/api/model-settings')
    if (error || !data) throw new Error()
    editable.value = data.editable
    configured.value = data.configured
    savedAddress.value = data.base_url
    restart.value = data.restart_required ?? false
    Object.assign(form, {
      provider: data.provider === 'fake' ? 'fake' : 'openai-compatible',
      base_url: data.base_url,
      model: data.model,
    })
  } catch {
    message.value = '模型设置加载失败，请刷新重试。'
  } finally {
    loading.value = false
  }
})
function failure(error: unknown, fallback: string): Error {
  return new Error((error as { message?: string })?.message ?? fallback)
}
async function fetchModels() {
  const current = version
  busy.value = 'models'
  message.value = ''
  try {
    const { data, error } = await api.POST('/api/model-settings/models', {
      body: {
        base_url: form.base_url,
        api_key: form.api_key,
        clear_key: form.clear_key,
      },
    })
    if (current !== version) return
    if (error || !data) throw failure(error, '获取失败，可直接输入模型 ID。')
    models.value = data.models
    message.value = data.models.length
      ? `已获取 ${data.models.length} 个模型。`
      : '服务未返回模型，可直接输入模型 ID。'
  } catch (error) {
    if (current === version)
      message.value = error instanceof Error ? error.message : '获取失败，可直接输入模型 ID。'
  } finally {
    busy.value = ''
  }
}
async function submit(test: boolean) {
  const current = version
  busy.value = test ? 'test' : 'save'
  message.value = ''
  const body = { ...form }
  try {
    if (test) {
      const { data, error } = await api.POST('/api/model-settings/test', { body })
      if (current !== version) return
      if (error || !data) throw failure(error, '连接测试失败')
      message.value = data.message
    } else {
      const { data, error } = await api.PUT('/api/model-settings', { body })
      if (error || !data) throw failure(error, '保存失败')
      configured.value = data.configured
      savedAddress.value = data.base_url
      restart.value = data.restart_required ?? true
      form.api_key = ''
      form.clear_key = false
      ElMessage.success('已保存，重启应用后生效。')
    }
  } catch (error) {
    if (current === version) message.value = error instanceof Error ? error.message : '操作失败'
  } finally {
    busy.value = ''
  }
}
</script>
<template>
  <section v-loading="loading" class="card model-settings" aria-label="模型设置">
    <p v-if="!loading && !editable">请在独立桌面版中配置模型。</p>
    <el-form
      v-if="editable"
      label-position="top"
      :disabled="busy === 'save'"
      @submit.prevent="submit(false)"
    >
      <el-form-item label="模式">
        <el-select v-model="form.provider" aria-label="模型模式">
          <el-option value="openai-compatible" label="真实模型（OpenAI-compatible）" />
          <el-option value="fake" label="演示模式" />
        </el-select>
      </el-form-item>
      <template v-if="form.provider !== 'fake'">
        <el-form-item label="服务地址"
          ><el-input
            v-model="form.base_url"
            aria-label="模型服务地址"
            placeholder="https://api.example.com/v1"
        /></el-form-item>
        <el-form-item label="API Key">
          <el-input
            v-model="form.api_key"
            type="password"
            autocomplete="new-password"
            aria-label="模型 API Key"
            :placeholder="canReuseKey ? '已配置，留空保留' : '请输入 API Key'"
          />
        </el-form-item>
        <el-form-item label="模型">
          <div class="model-picker">
            <el-select
              v-model="form.model"
              filterable
              allow-create
              default-first-option
              aria-label="模型名称"
              placeholder="选择或输入模型 ID"
            >
              <el-option v-for="id in models" :key="id" :value="id" :label="id" />
            </el-select>
            <el-button :loading="busy === 'models'" :disabled="!!busy" @click="fetchModels"
              >获取模型</el-button
            >
          </div>
        </el-form-item>
        <el-checkbox v-if="configured" v-model="form.clear_key">清除已存密钥</el-checkbox>
      </template>
      <p v-else class="subtle">使用示例数据，不调用真实模型。</p>
      <div class="model-actions">
        <el-button
          v-if="form.provider !== 'fake'"
          :loading="busy === 'test'"
          :disabled="!!busy || !form.model?.trim()"
          @click="submit(true)"
          >测试连接</el-button
        >
        <el-button
          native-type="submit"
          type="primary"
          :loading="busy === 'save'"
          :disabled="!!busy || (form.provider !== 'fake' && !form.model?.trim())"
          >保存模型设置</el-button
        >
      </div>
      <p v-if="restart" class="subtle" role="status">已保存，重启应用后生效。</p>
    </el-form>
    <p v-if="message" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.model-settings {
  width: 100%;
  max-width: 720px;
  box-sizing: border-box;
}
.model-picker {
  display: flex;
  gap: 12px;
  width: 100%;
  min-width: 0;
}
.model-picker .el-select {
  flex: 1;
  min-width: 0;
}
.model-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 24px;
}
.model-actions .el-button {
  margin: 0;
}
</style>
