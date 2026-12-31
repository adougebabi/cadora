import type { Message } from '@/lib/types'

// Display projection only. Reference lookups and read receipts use the original feed.
// A repeated warning keeps its controls on the most recent occurrence.
export function pmReadingMessages(messages: Message[]) {
  const result = messages.slice()
  const last = new Map<string, { index: number; count: number }>()
  for (const [i, m] of messages.entries()) {
    if (!m.conversationId?.startsWith('pm:') || !('taskId' in m) || !m.taskId) continue
    const key = JSON.stringify([m.conversationId, m.taskId])
    // Never combine a recurrence after recovery, a changed warning or a rich conflict report.
    if (
      m.kind !== 'event' ||
      m.level !== 'abnormal' ||
      m.anomaly ||
      m.handoff ||
      m.quota ||
      m.author === 'user'
    ) {
      last.delete(key)
      continue
    }
    const seen = last.get(key)
    last.set(key, { index: i, count: 1 })
    if (!seen) continue
    const j = seen.index
    const prior = messages[j]
    if (
      prior.kind !== 'event' ||
      prior.author !== m.author ||
      prior.text !== m.text ||
      prior.statusSummary !== m.statusSummary ||
      prior.detail !== m.detail ||
      !(m.at >= prior.at && m.at - prior.at <= 15 * 60_000)
    )
      continue
    const count = seen.count + 1
    last.set(key, { index: i, count })
    result[j] = {
      ...prior,
      level: 'process',
      text: m.taskId + ' 收到异常提醒。',
      detail: [prior.text, prior.statusSummary !== prior.text && prior.statusSummary, prior.detail]
        .filter(Boolean)
        .join('\n'),
    }
    result[i] = {
      ...m,
      statusSummary: [m.statusSummary !== m.text && m.statusSummary, '相同提醒共 ' + count + ' 次']
        .filter(Boolean)
        .join(' · '),
    }
  }
  return result
}
