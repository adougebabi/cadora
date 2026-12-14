import type { Space, Task } from './types'

export type SpaceEngine = Space['engines'][number]

export interface LimitedEngineImpact {
  spaceId: string
  spaceName: string
  engine: SpaceEngine
  tasks: Task[]
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000
const MANUAL_PAUSE_THRESHOLD_MS = 364 * ONE_DAY_MS

/** Open tasks held by this engine's limit or local pause: the server names the engine in quotaTarget
 * for parked tasks and for queued ones the scheduler skips (T-306). */
export function blockedTaskList(tasks: Task[], spaceId: string, engine: { name: string; instanceId?: string }): Task[] {
  return tasks.filter(t => {
    if (t.state === 'done' || t.state === 'canceled') return false
    const qt = t.quotaTarget
    if (!qt || qt.spaceId !== spaceId) return false
    if (engine.instanceId && qt.instanceId) return qt.instanceId === engine.instanceId
    return qt.name === engine.name
  })
}

export function blockedTasks(tasks: Task[], spaceId: string, engine: { name: string; instanceId?: string }) {
  return blockedTaskList(tasks, spaceId, engine).length
}

/** Limited engines across all spaces that currently block at least one open task in this board. */
export function collectLimitedEngineImpacts(spaces: Space[] | undefined, tasks: Task[]): LimitedEngineImpact[] {
  if (!spaces?.length || !tasks.length) return []
  const impacts: LimitedEngineImpact[] = []
  for (const space of spaces) {
    for (const engine of space.engines) {
      if (engine.state !== 'limited') continue
      const blocked = blockedTaskList(tasks, space.id, engine)
      if (blocked.length > 0) {
        impacts.push({
          spaceId: space.id,
          spaceName: space.name,
          engine,
          tasks: blocked,
        })
      }
    }
  }
  return impacts
}

export function uniqueBlockedTaskCount(impacts: LimitedEngineImpact[]): number {
  const ids = new Set<string>()
  for (const item of impacts) {
    for (const task of item.tasks) ids.add(task.id)
  }
  return ids.size
}

export function engineLimitStatusLabel(engine: SpaceEngine): string {
  if (engine.localPause) return '本地暂停'
  if (engine.limitSource === 'auth' || engine.limitSource === 'api_auth') return '鉴权失败'
  return '额度受限'
}

export function formatLimitTriggerText(impacts: LimitedEngineImpact[]): string {
  if (!impacts.length) return ''
  const first = impacts[0]
  const prefix = `${first.spaceName ? `${first.spaceName} · ` : ''}${first.engine.name}`
  if (impacts.length === 1) {
    return `${prefix} ${first.engine.localPause ? '本地暂停' : '受限'}，${first.tasks.length} 个任务无法派工`
  }
  const total = uniqueBlockedTaskCount(impacts)
  return `${prefix} 等 ${impacts.length} 个引擎受限，${total} 个任务无法派工`
}

export function formatBeijingDateTime(ms: number): string {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms))
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${get('month')}月${get('day')}日 ${get('hour')}:${get('minute')}`
}

export function formatBeijingHourMinute(ms: number): string {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms))
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${get('hour')}:${get('minute')}`
}

function ensureSentenceEnding(text: string): string {
  const trimmed = text.trim().replace(/[，,;；]+$/, '')
  if (!trimmed) return '当前额度已受限，暂不接收新派工。'
  return /[。！？]$/.test(trimmed) ? trimmed : `${trimmed}。`
}

/** Condense raw engine limit reasons into one short, plain-Chinese sentence for the board popover. */
export function summarizeLimitReason(engine: SpaceEngine): string {
  const raw = (engine.limitReason ?? '').trim()

  if (engine.localPause) {
    return engine.limitBotName
      ? `连续快速失败且无提交，已暂时暂停 ${engine.limitBotName} 派工。`
      : '连续快速失败且无提交，已暂时暂停该引擎派工。'
  }
  if (engine.limitSource === 'auth' || engine.limitSource === 'api_auth' || /鉴权失败|API Key 无效|invalid_api_key/i.test(raw)) {
    return '鉴权失败，请检查登录状态或 API 密钥后重试。'
  }
  if (engine.limitSource === 'api_balance' || /余额不足|insufficient_balance/i.test(raw)) {
    return '服务商余额不足，充值后可恢复派工。'
  }
  if (!raw) {
    return '当前额度已受限，暂不接收新派工。'
  }

  // Backend structured templates contain verbose fields like 账号未上报 / 窗口未上报 / 详见 R-xx 日志 / 原始回复.
  const isBackendTemplate = /引擎报告|引擎报错匹配|引擎返回\s*429|详见\s*R-\S+\s*日志|原始回复：|账号未上报|窗口未上报/.test(raw)
  if (isBackendTemplate) {
    const windowMatch =
      raw.match(/(5\s*小时|7\s*天)\s*窗口/) ??
      raw.match(/[，,]\s*([^\s，,；;]+)\s*窗口(?=[，,；;]|$)/)
    const windowName = windowMatch && !/未上报|报告/.test(windowMatch[1])
      ? windowMatch[1].replace(/\s+/g, ' ').trim()
      : ''
    const metricMatch = raw.match(/剩余\s*([^\s，,；;/]+)\s*\/\s*上限\s*([^\s，,；;]+)/)
    const metric = metricMatch && (metricMatch[1] !== '未知' || metricMatch[2] !== '未知')
      ? `剩余 ${metricMatch[1]} / 上限 ${metricMatch[2]}`
      : ''

    if (windowName && metric) {
      return `${windowName}额度窗口已用尽（${metric}），暂不接收新派工。`
    }
    if (windowName) {
      return `${windowName}额度窗口受限，暂不接收新派工。`
    }
    if (metric) {
      return `当前额度已受限（${metric}），暂不接收新派工。`
    }
    if (/429|限流|rate_limit/i.test(raw)) {
      return '触发服务商限流，暂不接收新派工。'
    }
    return '当前额度已用尽，暂不接收新派工。'
  }

  // Raw non-Chinese errors (e.g. "window exhausted", "HTTP 429 rate_limit_exceeded").
  if (!/[\u4e00-\u9fff]/.test(raw)) {
    if (/429|rate[_ -]?limit/i.test(raw)) return '触发服务商限流，暂不接收新派工。'
    return '当前额度已用尽，暂不接收新派工。'
  }

  // Custom Chinese reason: strip trailing log/scope boilerplate and keep the first concise sentence.
  const cleaned = raw
    .replace(/[，,；;]?\s*详见\s*R-\S+\s*日志[^。；;]*/g, '')
    .replace(/[；;]\s*(本次暂停|只暂停)[^。]*/g, '')
    .replace(/[，,]\s*原始回复：[^。；;]*/g, '')
    .trim()
  const firstSentence = cleaned.split(/[。\n；;]/).map(s => s.trim()).find(Boolean) ?? cleaned
  return ensureSentenceEnding(firstSentence)
}

export function formatLimitRecovery(engine: SpaceEngine, now: number): { timeText: string; basisText: string } {
  const until = engine.until ?? 0
  const isManualOnly = until > now && until - now > MANUAL_PAUSE_THRESHOLD_MS
  const isAuthOrBalance =
    engine.limitSource === 'auth' ||
    engine.limitSource === 'api_auth' ||
    engine.limitSource === 'api_balance' ||
    /鉴权失败|余额不足|invalid_api_key|insufficient_balance/i.test(engine.limitReason ?? '')

  if (until > now && !isManualOnly) {
    const timeText = `预计 ${formatBeijingDateTime(until)} 恢复（北京时间）`
    const basisText = engine.localPause
      ? engine.limitBotName
        ? `仅暂停 ${engine.limitBotName}，依据本地保护规则换算`
        : '依据本地保护规则换算'
      : engine.limitReset
        ? `依据 ${engine.name} 限流重置窗口换算`
        : `依据 ${engine.name} 限流退避窗口换算，每分钟自动探测`
    return { timeText, basisText }
  }

  if (isManualOnly || isAuthOrBalance) {
    return {
      timeText: '恢复时间未知，需手动处理',
      basisText: '需更新密钥或充值后恢复，也可就地解除限制',
    }
  }

  const probeText = engine.probeAt && engine.probeAt > now
    ? `每分钟自动探测，下次 ${formatBeijingHourMinute(engine.probeAt)}（北京时间）`
    : '每分钟自动探测，可用后自动解除'

  return {
    timeText: '恢复时间未知，等待自动探测',
    basisText: probeText,
  }
}
