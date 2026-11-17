import type { AutomationRun } from './api/automation'

/** Mirrors the server's inclusive window, including overnight windows. Server remains authoritative. */
export function withinAssistantWindow(
  timezone: string,
  start: string,
  end: string,
  now = new Date(),
): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value)
    const seconds = value('hour') * 3600 + value('minute') * 60 + value('second')
    const parse = (text: string) => {
      const [hour = 0, minute = 0, second = 0] = text.split(':').map(Number)
      return hour * 3600 + minute * 60 + second
    }
    const from = parse(start),
      to = parse(end)
    return from <= to ? seconds >= from && seconds <= to : seconds >= from || seconds <= to
  } catch {
    return false
  }
}

export function runDescription(run: AutomationRun): string {
  const reasons: Record<string, string> = {
    user_paused: '你已暂停这次找岗。',
    emergency_stop: '已紧急停止，请核对 BOSS 中的实际结果。',
    stopped_after_start: '停止前已有动作开始，请先核对实际结果，不要重复发送。',
    outside_allowed_window: '已超出允许运行时段，请在允许时段重新开始。',
    search_task_disabled: '这条找岗条件已停用。',
    login_required: '请打开 BOSS 完成登录。',
    challenge: '请打开 BOSS 处理验证后再继续。',
    incompatible: 'BOSS 页面暂不兼容，请接管查看，不要重复发送。',
    run_page_limit: '已达到本次页面上限。',
    run_job_limit: '已达到本次岗位上限。',
    run_action_limit: '已达到本次动作上限。',
    run_duration_limit: '已达到本次运行时长上限。',
  }
  if (run.status === 'unknown') return '请接管 BOSS 核对实际结果；不会自动重试这次动作。'
  if (run.stop_reason && reasons[run.stop_reason]) return reasons[run.stop_reason]
  if (run.status === 'failed') return '本次找岗失败，请查看停止详情并在 BOSS 核对后处理。'
  if (run.status === 'completed') return '本次找岗已结束，可到岗位和消息查看结果。'
  if (run.status === 'planned') return '已安排，等待 BOSS 就绪后执行。'
  if (run.status === 'running') return '正在按已保存的条件找岗，可随时紧急停止。'
  return '本次找岗已停止；重新开始前请核对条件和 BOSS 状态。'
}
