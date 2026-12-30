import type { AcceptanceResult, Message, Task } from '@/lib/types.ts'

export function summarize(result: AcceptanceResult) {
  const items = result.items ?? []
  const problems = items.filter(
    (i) => !i.passed && !['skip', 'baseline_fail', 'unverified'].includes(i.status ?? ''),
  )
  const raw = problems.map((i) => i.reason?.trim() ?? '')
  const diagnostics =
    /locator\.|timeout|deadline exceeded|(?:https?:|\/#\/)|[\r\n]|error:|stack trace|\d+px|^git /i
  const reasons = [
    ...new Set(
      raw.filter((t) => t && t.length <= 48 && !diagnostics.test(t)).map((t) => t.replace(/[。；]$/, '')),
    ),
  ]
  if (result.state === 'passed') return '本轮验收通过。'
  if (result.summary === '预览环境未就绪') return '预览环境未就绪，这轮还不能确认功能是否正常。'
  if (reasons.length) return reasons.slice(0, 2).join('，') + (problems.length > 2 ? '等问题仍未解决。' : '。')
  if (raw.some((t) => /timeout|deadline exceeded/i.test(t))) return '检查超时，具体原因还需要排查。'
  return result.summary && result.summary.length <= 60 && !diagnostics.test(result.summary)
    ? result.summary
    : '本轮未通过，未提供明确原因。'
}

export function processGroups<T extends Pick<Message, 'id'> & { taskId?: string }>(
  entries: T[],
  tasks: Map<string, Task>,
  pinned: Set<string>,
  filtered: boolean,
) {
  const groups: { entries: T[]; fold: boolean }[] = []
  for (const entry of entries) {
    const state = entry.taskId && tasks.get(entry.taskId)?.state
    const fold = !filtered && !pinned.has(entry.id) && (state === 'done' || state === 'canceled')
    const prev = groups.at(-1)
    if (prev && prev.fold === fold && prev.entries[0].taskId === entry.taskId) prev.entries.push(entry)
    else groups.push({ entries: [entry], fold })
  }
  return groups
}
