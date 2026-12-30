import type { EventMessage, Message, TextMessage } from '@/lib/types'
import { isUpdate } from '@/lib/status-update'

export { isUpdate }

export function messageTasks(m: Message) {
  if (m.kind === 'dispatch_batch') return Array.isArray(m.items) ? m.items.map(item => item?.taskId) : []
  return 'taskId' in m && m.taskId ? [m.taskId] : []
}

// The group API still sends handoffs and lifecycle updates as events.
export function eventBubble(event: EventMessage): TextMessage {
  const { id, conversationId, author, at, detail, handoff, taskId, text } = event
  const summary = handoff ? [taskId, handoff].filter(Boolean).join(' ')
    : text.replace(/^(T-\d+) 开始验收[：:]\s*/, '$1 开发提交 → 自动化验收: ')
  // A PM notice that an @mentioned bot is unavailable quotes the user's message; its reason is already in the text.
  if (event.unavailable && event.ackOf) return { id, conversationId, author, at, kind: 'text', text: summary, replyToMessageId: event.ackOf }
  return { id, conversationId, author, at, detail, quota: event.quota, kind: 'text', text: summary, taskId: author === 'user' ? taskId : undefined }
}

// Start events from the server contain only text. Keep the first start next to
// its dispatch even when other tasks were dispatched in the meantime.
export function groupDispatches(messages: Message[]) {
  const pending = new Map<string, string>()
  const starts = new Map<string, EventMessage>()
  const rows: Message[] = []
  let day = ''
  for (const m of messages) {
    const localDay = new Date(m.at).toDateString()
    if (day !== localDay) pending.clear()
    day = localDay
    if (m.kind === 'dispatch') pending.set(m.taskId, m.id)
    if (m.kind === 'event' && !m.handoff && typeof m.text === 'string') {
      const match = m.text.match(/^(T-\d+) 开始开发[：:]\s*(.+?)[（(](.+? @ .+?)[）)](.*)$/)
      if (match) {
        const [, taskId, bot, runtime, suffix] = match
        const event = { ...m, taskId, text: `${taskId} 开始开发: ${bot.trim()} (${runtime})${suffix}` }
        const dispatch = pending.get(taskId)
        if (dispatch) starts.set(dispatch, event)
        else rows.push(event)
        pending.delete(taskId)
        continue
      }
    }
    rows.push(m)
  }
  return rows.flatMap(m => {
    const start = starts.get(m.id)
    return start ? [m, start] : [m]
  })
}

export function sameUpdates(a: Message | undefined, b: Message | undefined) {
  return a && b && isUpdate(a) && isUpdate(b) && a.conversationId === b.conversationId &&
    new Date(a.at).toDateString() === new Date(b.at).toDateString()
}

export type GroupStatusUpdate = EventMessage | TextMessage

export function groupStatusUpdate(m?: Message, includePm = false): GroupStatusUpdate | undefined {
  if (!m?.conversationId || m.author === 'user') return
  if (!m.conversationId.startsWith('group:') && !(includePm && m.conversationId.startsWith('pm:'))) return
  if (m.kind !== 'event' && m.kind !== 'text') return
  if (typeof m.text !== 'string' || m.quota) return
  if (m.kind === 'event' && m.handoff) return
  if (m.kind === 'text' && (m.retry || m.decisionId || m.draftState || m.streaming || m.replyNotice || m.images?.length)) return
  if (m.level === 'milestone' || m.level === 'abnormal' || m.level === 'process' ||
      (typeof m.statusSummary === 'string' && m.statusSummary.trim()) || isUpdate(m)) return m
}

export function sameGroupStatusUpdates(a?: GroupStatusUpdate, b?: GroupStatusUpdate) {
  return !!a && !!b && a.conversationId === b.conversationId &&
    new Date(a.at).toDateString() === new Date(b.at).toDateString()
}

export function readableBytes(bytes: string) {
  const mb = Number(bytes) / 1024 ** 2
  return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB'
    : mb > 0 && mb < 0.01 ? '不足 0.01 MB' : Number(mb.toFixed(2)) + ' MB'
}

export function readableSpace(text: string) {
  return text.replace(/释放了\s*(\d+)\s*字节/g, (_, bytes) => '释放了 ' + readableBytes(bytes))
}
