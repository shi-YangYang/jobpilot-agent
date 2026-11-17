import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'Asia/Shanghai' })

const jd = `岗位：高级后端工程师
公司：合成科技
地点：北京线下
岗位职责：负责平台 API 设计与开发
任职要求：5 年以上经验，熟悉 Python、Docker 和 PostgreSQL
加分项：熟悉 LangGraph`

test.beforeEach(async ({ page }) => {
  await page.goto('/profile')
  const inputs = page.locator('input')
  await inputs.nth(0).fill('后端工程师')
  await inputs.nth(1).fill('3')
  const textareas = page.locator('textarea')
  await textareas.nth(0).fill('Python')
  await page.getByPlaceholder('上海, 远程').fill('上海')
  await page.getByPlaceholder('例如：偏好平台工程、基础设施').fill('平台工程')
  const hardLocation = page.getByRole('checkbox', { name: '地点是不可妥协的硬性偏好' })
  if (!(await hardLocation.isChecked())) {
    await page.getByText('地点是不可妥协的硬性偏好').click()
  }
  await page.getByRole('button', { name: '保存画像' }).click()
  await expect(page.getByText('画像已保存')).toBeVisible()
})

test('complete evaluation, evidence, tracking, correction, reevaluation and deletion', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '分析新岗位' }).click()
  await page.getByPlaceholder(/岗位：后端工程师/).fill(jd)
  await page.getByRole('button', { name: '创建评估' }).click()
  await expect(page).toHaveURL(/\/positions\//)
  await expect(page.getByText('建议跳过')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('匹配', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('信息未知', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('偏好冲突', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('不是录用概率')).toBeVisible()

  const positionId = page.url().split('/').at(-1)!
  const sourceDetailResponse = await page.request.get(`/api/positions/${positionId}`)
  const sourceDetail = await sourceDetailResponse.json()
  const sourceJob = sourceDetail.jobs[0]
  const invalidCorrection = await page.request.post(`/api/positions/${positionId}/corrections`, {
    data: {
      source_job_id: sourceJob.id,
      target_path: `evidence_items.${sourceJob.result.evidence_items.length}.status`,
      original_value: null,
      corrected_value: 'matched',
    },
  })
  expect(invalidCorrection.status()).toBe(422)
  expect((await invalidCorrection.json()).code).toBe('correction_path_invalid')
  const afterInvalidResponse = await page.request.get(`/api/positions/${positionId}`)
  expect((await afterInvalidResponse.json()).corrections).toHaveLength(0)

  const storedLastContact = '2026-08-21T02:30:00Z'
  const storedFollowUp = '2026-08-21T03:45:00Z'
  const trackingSeed = await page.request.patch(`/api/positions/${positionId}/tracking`, {
    data: { last_contact_at: storedLastContact, follow_up_at: storedFollowUp },
  })
  expect(trackingSeed.ok()).toBeTruthy()
  await page.reload()
  await page.getByRole('tab', { name: '求职进度', exact: true }).click()
  await expect(page.getByPlaceholder('选择最近联系时间')).toHaveValue('2026-08-21 10:30')
  await expect(page.getByPlaceholder('选择跟进时间')).toHaveValue('2026-08-21 11:45')

  await page.getByPlaceholder('例如：准备系统设计题').fill('准备系统设计题')
  await page.getByRole('button', { name: '保存进度' }).click()
  await expect(page.getByText('求职进度已更新')).toBeVisible()
  const afterPartialTrackingResponse = await page.request.get(`/api/positions/${positionId}`)
  const afterPartialTracking = await afterPartialTrackingResponse.json()
  expect(new Date(afterPartialTracking.last_contact_at).toISOString()).toBe(
    new Date(storedLastContact).toISOString(),
  )
  expect(new Date(afterPartialTracking.follow_up_at).toISOString()).toBe(
    new Date(storedFollowUp).toISOString(),
  )

  await page.getByRole('button', { name: '保存人工修正' }).click()
  const correctionDialog = page.getByRole('dialog', { name: '保存人工修正' })
  await correctionDialog.locator('input').last().fill('后端平台工程师')
  await correctionDialog.getByRole('button', { name: '保存修正' }).click()
  await expect(page.getByText(/修正已保存/)).toBeVisible()
  await page.getByRole('button', { name: '重新评估' }).click()
  await expect(page.getByText('已创建新的评估尝试')).toBeVisible()
  await expect(page.getByRole('heading', { name: '后端平台工程师' })).toBeVisible({
    timeout: 20_000,
  })
  await expect(page.getByText('已保存 1 项人工修正')).toBeVisible()
  const detailResponse = await page.request.get(`/api/positions/${positionId}`)
  const detail = await detailResponse.json()
  expect(detail.jobs[0].result.parsed_job.title.value).toBe('后端平台工程师')
  expect(detail.jobs[1].result.parsed_job.title.value).toBe('高级后端工程师')

  await page.getByRole('button', { name: '删除岗位' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page).toHaveURL('/')
})

test('failed evaluation retries as a separate successful attempt', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '分析新岗位' }).click()
  await page.getByPlaceholder(/岗位：后端工程师/).fill(`${jd}\n[FAKE_FAIL_ONCE]`)
  await page.getByRole('button', { name: '创建评估' }).click()
  await expect(page.getByText('评估失败')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/暂时不可用/)).toBeVisible()
  const failedPositionId = page.url().split('/').at(-1)!
  const failedDetailResponse = await page.request.get(`/api/positions/${failedPositionId}`)
  const failedDetail = await failedDetailResponse.json()
  expect(failedDetail.jobs[0].provider_requests).toBe(1)
  await page.getByRole('button', { name: '重试为新任务' }).click()
  await expect(page.getByText('建议跳过')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('tab', { name: '历史', exact: true }).click()
  await expect(page.getByText('失败', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '删除岗位' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
})
