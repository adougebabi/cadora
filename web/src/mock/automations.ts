import { ApiError } from '@/lib/http'
import type { AutomationInput, AutomationItem, AutomationListResponse, AutomationSchedule, CreateAutomationInput } from '@/lib/types'
import { demoStorageKey } from './config'

const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const hour = 60 * 60 * 1000
const day = 24 * hour
const beijingOffset = 8 * hour
const dailySchedule = { kind: 'daily', at: '18:00' } as const
const weeklySchedule: AutomationSchedule = { kind: 'weekly', at: '10:00', weekdays: [1] }

function nextRun(schedule: AutomationSchedule, now = Date.now()) {
  if (schedule.kind === 'interval') return now + schedule.minutes * 60_000
  const [hours, minutes] = schedule.at.split(':').map(Number)
  let next = new Date(now + beijingOffset).setUTCHours(hours, minutes, 0, 0) - beijingOffset
  if (next <= now) next += day
  if (schedule.kind === 'weekly') {
    while (!schedule.weekdays.includes((new Date(next + beijingOffset).getUTCDay() + 6) % 7 + 1)) next += day
  }
  return next
}

function scheduleText(schedule: AutomationSchedule) {
  if (schedule.kind === 'daily') return `每天 ${schedule.at}`
  if (schedule.kind === 'weekly') return `每周${weekdays.filter((_, index) => schedule.weekdays.includes(index + 1)).join('、')} ${schedule.at}`
  return schedule.minutes % 60 === 0 ? `每 ${schedule.minutes / 60} 小时` : `每 ${schedule.minutes} 分钟`
}

const now = Date.now()
const nextDaily = nextRun(dailySchedule, now)
const builtins: AutomationItem[] = [
  { id: 'daily-report', name: '每日进度汇报', kind: 'pm_prompt', source: 'builtin', schedule: dailySchedule,
    scheduleText: scheduleText(dailySchedule), prompt: '用 project_status、list_tasks 看今天合并了什么、卡在哪里、明天先做什么，三到五句；今天没有进展就只回复 SKIP',
    target: 'pm', lastRunAt: nextDaily - day, nextRunAt: nextDaily, enabled: true, toggleable: true, editable: true, deletable: false },
  { id: 'weekly-review', name: '每周复盘', kind: 'retro_weekly', source: 'builtin', schedule: null,
    scheduleText: '每周一次 · 复盘时段内', lastRunAt: null, nextRunAt: null, enabled: false, toggleable: true, editable: false, deletable: false },
]
const system: AutomationItem = {
  id: 'sys:pm_patrol', name: '系统巡检', kind: 'system', source: 'system', scheduleText: '每 5 分钟',
  lastRunAt: now - 2 * 60_000, nextRunAt: null, enabled: true, toggleable: false, editable: false, deletable: false,
}
const changes = new Map<string, AutomationItem[]>()
const storageKey = (projectId: string) => demoStorageKey(`automations:${projectId}`)

function read(projectId: string): AutomationItem[] {
  if (changes.has(projectId)) return changes.get(projectId)!
  try {
    const saved = localStorage.getItem(storageKey(projectId))
    if (saved) return JSON.parse(saved) as AutomationItem[]
  } catch { /* use the initial data if storage is unavailable */ }
  if (projectId !== 'cadora') return []
  return builtins.map(item => {
    let enabled = item.enabled
    try {
      // Preserve switches saved by the original demo.
      const saved = localStorage.getItem(demoStorageKey(`automations:${projectId}:${item.id}`))
      if (saved === 'true' || saved === 'false') enabled = saved === 'true'
    } catch { /* use the initial state */ }
    const schedule = item.schedule ?? weeklySchedule
    return { ...item, enabled, nextRunAt: enabled ? nextRun(schedule) : null }
  })
}

function write(projectId: string, items: AutomationItem[]) {
  changes.set(projectId, items)
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(items))
  } catch { /* keep the change for this session */ }
}

function invalid(message: string): never {
  throw new ApiError(400, 'INVALID', message)
}

function normalize(input: AutomationInput): AutomationInput {
  const name = input.name.trim()
  if (!name || [...name].length > 20) invalid('name 必须为 1–20 个字符')
  if (!input.prompt.trim() || [...input.prompt].length > 2000) invalid('prompt 必须为 1–2000 个字符，且不能全为空白')
  if (input.target !== 'pm' && input.target !== 'group') invalid('target 必须为 pm 或 group')
  const { schedule } = input
  if (schedule.kind === 'interval') {
    if (!Number.isInteger(schedule.minutes) || schedule.minutes < 30 || schedule.minutes > 10080) {
      invalid('schedule.minutes 必须在 30–10080 分钟范围内')
    }
    return { ...input, name, schedule: { kind: 'interval', minutes: schedule.minutes } }
  }
  if (schedule.kind !== 'daily' && schedule.kind !== 'weekly') invalid('schedule.kind 必须为 daily、weekly 或 interval')
  if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(schedule.at)) invalid('schedule.at 必须为 HH:MM（00:00–23:59）')
  if (schedule.kind === 'daily') return { ...input, name, schedule: { kind: 'daily', at: schedule.at } }
  if (!schedule.weekdays.length || schedule.weekdays.some(value => !Number.isInteger(value) || value < 1 || value > 7)) {
    invalid('schedule.weekdays 至少选择一天，范围为 1–7（周一到周日）')
  }
  return { ...input, name, schedule: { kind: 'weekly', at: schedule.at, weekdays: [...new Set(schedule.weekdays)].sort() } }
}

export const mockAutomations = {
  async list(projectId: string): Promise<AutomationListResponse> {
    const items = read(projectId)
    return { items: projectId === 'cadora' ? [...items, system] : items }
  },

  async create(projectId: string, { target = 'pm', enabled = true, ...input }: CreateAutomationInput): Promise<AutomationItem> {
    const data = normalize({ ...input, target, enabled })
    const createdAt = Date.now()
    const id = 'AU-' + Array.from(crypto.getRandomValues(new Uint32Array(2)), value => value.toString(36)).join('-')
    const item: AutomationItem = {
      ...data, id, createdAt, kind: 'pm_prompt', source: 'user', toggleable: true, editable: true, deletable: true,
      scheduleText: scheduleText(data.schedule), lastRunAt: null,
      nextRunAt: data.enabled ? nextRun(data.schedule, createdAt) : null,
    }
    write(projectId, [...read(projectId), item])
    return item
  },

  async patch(projectId: string, id: string, input: Partial<AutomationInput>): Promise<AutomationItem> {
    if (id.startsWith('sys:')) invalid('这是系统巡检，保护派工和磁盘，不能在这里停用')
    const items = read(projectId)
    const item = items.find(candidate => candidate.id === id)
    if (!item) throw new ApiError(404, 'NOT_FOUND', '找不到这条自动化')
    if (!item.editable && Object.keys(input).some(key => key !== 'enabled')) invalid('内置每周复盘只允许修改 enabled')
    const enabled = input.enabled ?? item.enabled ?? false
    const updated = { ...item, enabled }
    if (item.editable && item.schedule) {
      const data = normalize({
        name: input.name ?? item.name ?? '',
        schedule: input.schedule ?? item.schedule,
        prompt: input.prompt ?? item.prompt ?? '',
        target: input.target ?? item.target ?? 'pm',
        enabled,
      })
      Object.assign(updated, data, { scheduleText: scheduleText(data.schedule) })
    }
    if (!enabled) updated.nextRunAt = null
    else if (!item.enabled || JSON.stringify(item.schedule) !== JSON.stringify(updated.schedule)) {
      updated.nextRunAt = nextRun(updated.schedule ?? weeklySchedule)
    }
    write(projectId, items.map(row => row.id === id ? updated : row))
    return updated
  },

  async delete(projectId: string, id: string): Promise<void> {
    if (id.startsWith('sys:')) invalid('这是系统巡检，保护派工和磁盘，不能在这里删除')
    const items = read(projectId)
    const item = items.find(candidate => candidate.id === id)
    if (!item) throw new ApiError(404, 'NOT_FOUND', '找不到这条自动化')
    if (!item.deletable) invalid('内置自动化不能删除，可以停用')
    write(projectId, items.filter(row => row.id !== id))
  },
}
