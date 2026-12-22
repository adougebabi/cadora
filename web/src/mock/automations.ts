import { demoStorageKey } from './config'

export interface AutomationItem {
  id: string
  name?: string | null
  scheduleText?: string | null
  lastRunAt?: number | null
  nextRunAt?: number | null
  enabled?: boolean | null
  toggleable?: boolean | null
}

const hour = 60 * 60 * 1000
const now = Date.now()
const dailyAt = new Date(now + 8 * hour).setUTCHours(10, 0, 0, 0) - 8 * hour
const nextDaily = dailyAt > now ? dailyAt : dailyAt + 24 * hour
const daysToMonday = (8 - new Date(now + 8 * hour).getUTCDay()) % 7
const nextMonday = dailyAt + (daysToMonday || (dailyAt <= now ? 7 : 0)) * 24 * hour

const items: AutomationItem[] = [
  { id: 'daily-report', name: '每日进度汇报', scheduleText: '每天 18:00', lastRunAt: nextDaily - 24 * hour, nextRunAt: nextDaily, enabled: true, toggleable: true },
  { id: 'weekly-review', name: '每周复盘', scheduleText: '每周一次 · 复盘时段内', lastRunAt: null, nextRunAt: nextMonday, enabled: false, toggleable: true },
  { id: 'sys:pm_patrol', name: '系统巡检', scheduleText: '每 5 分钟', lastRunAt: now - 2 * 60 * 1000, nextRunAt: null, enabled: true, toggleable: false },
]

const changes = new Map<string, boolean>()

function read(projectId: string, item: AutomationItem): AutomationItem {
  const key = demoStorageKey(`automations:${projectId}:${item.id}`)
  let enabled = changes.get(key)
  if (enabled === undefined) {
    try {
      const saved = localStorage.getItem(key)
      if (saved === 'true' || saved === 'false') enabled = saved === 'true'
    } catch { /* keep the initial state if storage is unavailable */ }
  }
  enabled ??= item.enabled ?? undefined
  return { ...item, enabled, nextRunAt: enabled === false ? null : item.nextRunAt }
}

export const mockAutomations = {
  async list(projectId: string): Promise<{ items: AutomationItem[] }> {
    return { items: projectId === 'cadora' ? items.map(item => read(projectId, item)) : [] }
  },

  // Local equivalent of PATCH /projects/{projectId}/automations/{id}.
  async patch(projectId: string, id: string, { enabled }: { enabled: boolean }): Promise<AutomationItem> {
    const item = projectId === 'cadora' ? items.find(item => item.id === id) : undefined
    if (!item?.toggleable) throw new Error('此自动化无法启停')
    const key = demoStorageKey(`automations:${projectId}:${id}`)
    changes.set(key, enabled)
    try {
      localStorage.setItem(key, String(enabled))
    } catch { /* keep the change for this session */ }
    return read(projectId, item)
  },
}
