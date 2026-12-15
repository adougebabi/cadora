import type { TimeRange } from '@/lib/types'

/** DeepSeek's off-peak hours (北京时间): weekdays outside 9–12 and 14–18, and all weekend. */
export const DEEPSEEK_OFF_PEAK: { retroWindows: TimeRange[]; retroWeekends: boolean } = {
  retroWindows: [{ start: '18:00', end: '09:00' }, { start: '12:00', end: '14:00' }],
  retroWeekends: true,
}

export function clockMinutes(v: string) {
  const [h, m] = v.split(':').map(Number)
  return h * 60 + m
}

/** Mirrors model.ProjectSettings.RetroAllowed so the card can say whether reviews may run right now. */
export function reviewAllowed(windows: TimeRange[], weekends: boolean, at = new Date()) {
  if (!windows.length) return true
  const bj = new Date(at.getTime() + 8 * 3600_000) // read the UTC fields as 北京时间
  const day = bj.getUTCDay()
  if (weekends && (day === 0 || day === 6)) return true
  const m = bj.getUTCHours() * 60 + bj.getUTCMinutes()
  return windows.some(({ start, end }) => {
    const s = clockMinutes(start)
    const e = clockMinutes(end)
    if (s === e) return true
    return s < e ? m >= s && m < e : m >= s || m < e
  })
}
