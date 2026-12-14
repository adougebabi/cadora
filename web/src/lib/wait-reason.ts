import type { Task } from './types.ts'

export const BEIJING_TIMEZONE = 'Asia/Shanghai'
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toBeijingParts(ms: number) {
  const d = new Date(ms + BEIJING_OFFSET_MS)
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  }
}

/** Formats a millisecond timestamp as Beijing HH:MM (24-hour, no timezone suffix). */
export function formatBeijingTime(ms: number): string {
  const p = toBeijingParts(ms)
  return `${pad2(p.hour)}:${pad2(p.minute)}`
}

/** Formats a millisecond timestamp as Beijing M/D HH:MM (24-hour, no timezone suffix). */
export function formatBeijingDateTime(ms: number): string {
  const p = toBeijingParts(ms)
  return `${p.month}/${p.day} ${pad2(p.hour)}:${pad2(p.minute)}`
}

/** Formats a millisecond timestamp as Beijing YYYY/M/D HH:MM:SS (24-hour). */
export function formatBeijingFullDateTime(ms: number): string {
  const p = toBeijingParts(ms)
  return `${p.year}/${p.month}/${p.day} ${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
}

function shiftUtcToBeijing(
  month: number | null,
  day: number | null,
  hour: number,
  minute: number,
  second?: number,
) {
  // Reference leap-free year; Beijing time has a fixed UTC+8 offset with no DST.
  const ms = Date.UTC(2026, (month ?? 1) - 1, day ?? 1, hour, minute, second ?? 0)
  return toBeijingParts(ms)
}

/**
 * Converts UTC timestamps embedded in legacy server text into Beijing time (UTC+8) and removes "UTC".
 * Handles ISO strings, "MM-DD HH:MM(:SS) UTC", and "HH:MM(:SS) UTC".
 */
export function replaceUtcWithBeijing(text: string): string {
  if (!text || (!/\bUTC\b/.test(text) && !/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text))) return text
  const hadExplicitUtc = /\bUTC\b/.test(text)
  let out = text.replace(
    /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|\+00:?00)/g,
    (_, y, m, d, hh, mm) => {
      const ms = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm))
      const p = toBeijingParts(ms)
      return `${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}`
    },
  )
  out = out.replace(
    /(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*UTC\b/g,
    (_, m, d, hh, mm, ss) => {
      const p = shiftUtcToBeijing(Number(m), Number(d), Number(hh), Number(mm), ss ? Number(ss) : 0)
      const time = ss ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}` : `${pad2(p.hour)}:${pad2(p.minute)}`
      return `${pad2(p.month)}-${pad2(p.day)} ${time}`
    },
  )
  out = out.replace(
    /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*UTC\b/g,
    (_, hh, mm, ss) => {
      const p = shiftUtcToBeijing(null, null, Number(hh), Number(mm), ss ? Number(ss) : 0)
      return ss ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}` : `${pad2(p.hour)}:${pad2(p.minute)}`
    },
  )
  if (hadExplicitUtc) {
    // Legacy UTC server strings also wrote probe clocks ("下次 06:07", "06:06 探测") in UTC without a suffix.
    out = out.replace(/(下次\s*)(\d{1,2}):(\d{2})/g, (_, prefix, hh, mm) => {
      const p = shiftUtcToBeijing(null, null, Number(hh), Number(mm))
      return `${prefix}${pad2(p.hour)}:${pad2(p.minute)}`
    })
    out = out.replace(/(\d{1,2}):(\d{2})(\s*探测)/g, (_, hh, mm, suffix) => {
      const p = shiftUtcToBeijing(null, null, Number(hh), Number(mm))
      return `${pad2(p.hour)}:${pad2(p.minute)}${suffix}`
    })
  }
  return out
}

const RAW_DIAGNOSTIC_RE =
  /详见\s*R-\d+|账号未上报|窗口未上报|剩余\s*(?:未知|\d)|按本地规则|无有效重置时间|只暂停\s+\S+，同引擎|自动探测|探测仍受限|探测没有结论|下次\s*\d{1,2}:\d{2}|引擎报错匹配|引擎报告|原始回复|原始记录|判定依据：|\bUTC\b|已开工，(?:留给|额度恢复后由)/

const ENGLISH_ERROR_RE = /[A-Za-z]{3,}(?:\s+[A-Za-z]{2,}){3,}/

/** True when a reason string carries raw engine diagnostics, probe logs, UTC markers, or English errors. */
export function isRawDiagnosticReason(text: string): boolean {
  return RAW_DIAGNOSTIC_RE.test(text) || ENGLISH_ERROR_RE.test(text)
}

/** True when a message detail should fold behind "展开详情" instead of spilling into mobile MetaLine. */
export function isVerboseDetail(detail?: string): boolean {
  if (!detail) return false
  return detail.includes('\n') || detail.length > 60 || isRawDiagnosticReason(detail)
}

/** Extracts a recovery / retry clock time in Beijing HH:MM, ignoring probe timestamps. */
export function extractRecoveryTime(text: string): string {
  if (!text) return ''
  // Remove probe logs before scanning so "下次 06:07" or "06:06 探测仍受限" is never mistaken for recovery time.
  const withoutProbe = text
    .replace(/[；;]\s*每\s*\d+\s*分钟自动探测[\s\S]*$/, '')
    .replace(/[，,]\s*下次\s*\d{1,2}:\d{2}[\s\S]*$/, '')
    .replace(/\d{1,2}:\d{2}\s*探测[\s\S]*$/, '')

  const normalized = replaceUtcWithBeijing(withoutProbe)
  const retryMatch = normalized.match(
    /(?:预计\s*|将于\s*|至\s*|到\s*)?(?:\d{1,2}-\d{1,2}\s+)?(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:重置后重试|重置后再试|重置|后重试|后自动重试|后由[^，。；]*重试|恢复)/,
  )
  if (retryMatch) {
    return `${pad2(Number(retryMatch[1]))}:${retryMatch[2]}`
  }
  return ''
}

const KNOWN_ENGINES = ['Claude Code', 'API 引擎', 'Codex', 'Gemini', 'Claude'] as const

function extractEngineName(text: string, fallback?: string): string {
  if (fallback?.trim()) return fallback.trim()
  for (const name of KNOWN_ENGINES) {
    if (text.includes(name)) return name
  }
  const spacePrefix = text.match(/^[^·\n]+·\s*([A-Za-z][A-Za-z0-9._-]*(?:\s+Code)?|API\s*引擎)\b/)
  if (spacePrefix) return spacePrefix[1].trim()
  const waitingFor = text.match(/等\s*([A-Za-z][A-Za-z0-9._-]*(?:\s+Code)?|API\s*引擎)\s*额度/)
  if (waitingFor) return waitingFor[1].trim()
  const leading = text.match(/^([A-Za-z][A-Za-z0-9._-]*(?:\s+Code)?)\s+(?:引擎|额度|周额度|本地暂停|鉴权|限流|触发|受限)/)
  if (leading) return leading[1].trim()
  return ''
}

export interface ShortReasonOptions {
  queueWait?: Task['queueWait']
  quotaTarget?: Task['quotaTarget']
  instanceName?: string
  untilMs?: number
}

/**
 * Turns a verbose backend waiting/parked reason into a single short human-readable Chinese sentence
 * using Beijing time (UTC+8), omitting run IDs, probe logs, UTC markers, and raw English errors.
 */
export function shortWaitReason(raw: string, opts: ShortReasonOptions = {}): string {
  const full = raw.trim()
  if (!full) {
    if (opts.quotaTarget) {
      const engine = opts.instanceName?.trim() || opts.quotaTarget.name
      const time = opts.untilMs && opts.untilMs > Date.now() ? formatBeijingTime(opts.untilMs) : ''
      if (opts.quotaTarget.localPause) {
        return time ? `${engine} 已本地暂停 · 预计 ${time} 恢复` : `${engine} 已本地暂停`
      }
      return time ? `${engine} 额度用完 · 预计 ${time} 恢复` : `${engine} 额度用完 · 等待恢复`
    }
    if (opts.queueWait === 'quota') return '额度用完 · 等待恢复'
    return ''
  }

  // 1. Dependency waits: "依赖 T-329，完成后自动重试" -> "等待 T-329 完成"
  if (opts.queueWait === 'dependency' || /^依赖\s+T-\d+/.test(full)) {
    if (full.includes('循环')) {
      const firstId = full.match(/T-\d+/)?.[0]
      return firstId ? `依赖循环（${firstId}）· 需先解除` : '依赖循环 · 需先解除'
    }
    const immediatePart = full
      .replace(/^依赖\s+/, '')
      .split(/→|[，,]|还没完成|完成后/)[0] ?? ''
    const ids = [...new Set(immediatePart.match(/T-\d+/g) ?? [])]
    if (ids.length > 0) {
      return `等待 ${ids.slice(0, 2).join('、')} 完成`
    }
    return '等待前置任务完成'
  }

  // 2. Dependency errors: keep concise first line without multiline or UTC
  if (opts.queueWait === 'dependency_error') {
    const firstLine = replaceUtcWithBeijing(full.split('\n', 1)[0].trim())
    return firstLine || '依赖异常'
  }

  // 3. Daily budget exhausted
  if (/预算.*已用完|每日预算/.test(full)) {
    return '今日预算已用完 · 明日恢复'
  }

  // 4. API engine configuration / disabled instance
  if (/还没配置完整|未配置完整/.test(full)) {
    return 'API 引擎未配置完整'
  }
  if (/实例.*已停用|已停用/.test(full) && /API|实例/.test(full)) {
    return 'API 引擎实例已停用'
  }

  // 5. Engine quota / rate limit / auth / balance / local pause
  const isQuotaLike =
    opts.queueWait === 'quota' ||
    !!opts.quotaTarget ||
    /额度|限额|限流|429|窗口受限|鉴权失败|余额不足|本地暂停|很快就失败|out of credits|usage limit|rate limit/i.test(full) ||
    isRawDiagnosticReason(full)

  if (isQuotaLike) {
    // Already a concise clean phrase (e.g. "Codex 额度不足" or "额度不足"): keep verbatim.
    if (
      !isRawDiagnosticReason(full) &&
      !full.includes('\n') &&
      !/[，,；;：:·]/.test(full) &&
      full.length <= 20
    ) {
      return full
    }
    const engine = extractEngineName(full, opts.instanceName || opts.quotaTarget?.name)
    const prefix = engine ? `${engine} ` : ''
    const time =
      (opts.untilMs && opts.untilMs > Date.now() ? formatBeijingTime(opts.untilMs) : '') ||
      extractRecoveryTime(full)
    const recovery = time ? ` · 预计 ${time} 恢复` : ''

    if (opts.quotaTarget?.localPause || /本地暂停|很快就失败/.test(full)) {
      return `${prefix}已本地暂停${recovery}`
    }
    if (/鉴权失败|API Key 无效|登录状态|unauthorized|invalid.*key/i.test(full)) {
      return `${prefix}鉴权失败 · 需检查登录或密钥`
    }
    if (/余额不足|insufficient.*balance/i.test(full)) {
      return `${prefix}余额不足 · 需充值`
    }
    if (/429|限流|窗口受限|rate.?limit/i.test(full)) {
      return `${prefix}触发限流${recovery || ' · 等待恢复'}`
    }
    return `${prefix}额度用完${recovery || ' · 等待恢复'}`
  }

  // 6. Transient / network backoff retry
  if (/临时错误/.test(full) && /重试/.test(full)) {
    const time = extractRecoveryTime(full)
    const kind = /网络|DNS/i.test(full) ? '网络临时错误' : '临时错误'
    return time ? `${kind} · 预计 ${time} 重试` : `${kind} · 等待重试`
  }

  // 7. Human WIP cap
  if (/等你处理的事/.test(full)) {
    return '待处理项已达上限 · 等待处理'
  }

  // 8. Slots full
  if (/^槽位已满.*等\s*(T-\d+)/.test(full)) {
    const id = full.match(/T-\d+/)?.[0]
    return id ? `等待 ${id} 释放槽位` : '槽位已满 · 等待空出'
  }
  if (/^槽位已(?:满|用)/.test(full)) {
    return '槽位已满 · 等待空出'
  }

  // 9. Space / bot availability
  if (/空间都不在线/.test(full)) return '执行空间不在线'
  if (/还没有分配.*空间/.test(full)) return '项目未分配空间'
  if (/没有空间能跑/.test(full)) return '暂无可用执行空间'
  if (/没有接这个难度的\s*bot/.test(full)) return '暂无可接单的 bot'
  if (/能解决冲突的\s*bot\s*现在都用不了/.test(full)) return '暂无可用冲突处理 bot'
  if (/没有排队中的运行/.test(full)) return '马上重新排队'

  // 10. Generic fallback: first line, Beijing time, strip log IDs / probe logs / raw English errors.
  let line = replaceUtcWithBeijing(full.split('\n', 1)[0].trim())
  line = line
    .replace(/[，,；;]\s*详见\s*R-\d+\s*日志[\s\S]*$/, '')
    .replace(/[；;]\s*每\s*\d+\s*分钟自动探测[\s\S]*$/, '')
    .replace(/[（(][^）)]*[A-Za-z]{3,}(?:\s+[A-Za-z]{2,}){2,}[^）)]*[）)]/g, '')
    .replace(/[，,；;：:]\s*$/, '')
    .trim()

  if (!line || (ENGLISH_ERROR_RE.test(line) && !/[\u4e00-\u9fff]/.test(line))) {
    return '执行异常 · 详情见任务页'
  }
  return line
}

/**
 * Formats chat status text: converts any legacy UTC timestamps to Beijing time, and condenses
 * raw engine status log dumps if they appear directly in a status message body.
 */
export function formatChatStatusText(text: string): string {
  if (!text) return text
  const beijing = replaceUtcWithBeijing(text)
  if (!isRawDiagnosticReason(beijing)) return beijing
  const prefixMatch = beijing.match(/^(T-\d+\s*(?:[：:]\s*|卡住了[，,]\s*))([\s\S]+)$/)
  if (prefixMatch) {
    const brief = shortWaitReason(prefixMatch[2])
    if (brief) return `${prefixMatch[1]}${brief}`
  }
  // Only condense single-block diagnostic dumps; keep normal prose with embedded details intact.
  if (!beijing.includes('\n') && /引擎报错匹配|账号未上报|窗口未上报|详见\s*R-\d+/.test(beijing)) {
    return shortWaitReason(beijing)
  }
  return beijing
}
