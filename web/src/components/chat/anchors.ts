import type { Message, Task } from '@/lib/types'

export type Anchor = { id: string; at: number; task: string; title: string; label: string; pending: boolean }

// Nested process entries and their enclosing group can have the same id.
// Use the inner row, otherwise aligning a message can land on the whole group.
export function renderedRows(log: HTMLElement) {
  const rows = new Map<string, HTMLElement>()
  for (const el of log.querySelectorAll<HTMLElement>('[data-message-id],[data-folded-message-id]')) {
    const id = el.dataset.messageId || el.dataset.foldedMessageId
    if (id) rows.set(id, el)
  }
  return rows
}

function classify(m: Message, row: HTMLElement, task?: Task): [string, boolean, string?] | undefined {
  const has = (selector: string) => !!row.querySelector(selector)
  // Match the rendered action state, including local replies and superseded cards.
  const pending = has('[data-chat-pending]')
  if (has('[data-plan-answer]')) return ['答复问题', true]
  if (has('[data-plan-actions]')) return ['确认方案', true]
  if (m.kind === 'decision' || (m.kind === 'text' && m.decisionId && m.question)) {
    return [pending ? '待决策' : '决策记录', pending, m.question]
  }
  if (m.kind === 'text' || m.kind === 'event') {
    if (m.kind === 'text' && row.dataset.sendStatus === 'failed') return ['发送失败', true, m.text]
    if (m.quota) {
      const active = !m.quota.released && pending
      return [active ? '额度受限' : '额度记录', active, m.text]
    }
    if (m.level === 'abnormal')
      return ['异常告警', has('[data-core-card="anomaly"] details'), m.anomaly?.title || m.text]
    if (m.level === 'milestone') return ['里程碑', false, m.text]
    if (m.kind === 'text' && m.author === 'user') return ['用户消息', false, m.text]
  }
  if (m.kind === 'dispatch') {
    const blocked = !!m.failure || task?.queueWait === 'dependency_error'
    return [blocked ? '派工受阻' : '派工', blocked, m.title]
  }
  if (m.kind === 'dispatch_batch')
    return ['批量派工', has('.lc-warning') || m.items.some((item) => !!item.failure), m.items.length + ' 项任务']
  if (m.kind === 'prototype') {
    const review = m.state === 'draft' && pending
    return [review ? '评审原型' : '原型记录', review, m.note]
  }
  if (m.kind === 'investigation') return ['调查报告', false, m.title]
  if (m.kind !== 'result') return
  if (has('[data-merge-confirmation="pending"]') || has('[data-core-card="acceptance"]')) {
    const pending = has('[data-merge-confirmation="pending"], [data-chat-pending]')
    return [pending ? '确认合并' : '合并记录', pending, m.taskTitle || m.headline]
  }
  if (m.development?.state === 'stopped') return ['开发中断', pending, m.headline]
  if (m.acceptanceResult?.escalated) return ['验收受阻', true, m.headline]
  if (m.acceptanceResult || m.acceptance) return ['验收报告', false, m.headline]
  if (m.commit) return ['代码提交', false, m.headline]
  return ['工作记录', false, m.headline]
}

export function readAnchors(
  log: HTMLElement,
  conversation: { tasks?: Task[]; messages: Message[] },
  rows = renderedRows(log),
) {
  const tasks = new Map(conversation.tasks?.map((t) => [t.id, t]))
  const points: Anchor[] = []
  for (const m of conversation.messages) {
    const row = rows.get(m.id)
    if (!row) continue
    const id = ('taskId' in m && m.taskId) || ''
    const task = tasks.get(id)
    const entry = classify(m, row, task)
    if (!entry) continue
    const [label, pending, fallback] = entry
    if (!pending && !['决策记录', '合并记录', '原型记录', '异常告警', '开发中断'].includes(label)) continue
    const title = (task?.title || fallback || label).replace(/\s+/g, ' ').trim()
    points.push({ id: m.id, at: Number.isFinite(m.at) ? m.at : 0, task: id, title, label, pending })
  }
  return points
}

// Only light the message itself, never its full-width list item. A compact
// status can share its row with an avatar, timestamp and quote toolbar.
const flashes = new WeakMap<Document, Animation>()
export function flashMessage(row: HTMLElement) {
  const surface =
    row.querySelector<HTMLElement>(
      '.chat-archive, .chat-history, .chat-wait, [data-pattern-card], [data-slot="message-bubble"], .chat-brief > button, .iris-handoff',
    ) ?? row.querySelector<HTMLElement>('[data-slot="message-head"] > span:first-child, [data-task-chip]')
  if (!surface) return
  const doc = row.ownerDocument
  flashes.get(doc)?.cancel()
  const reduced = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches
  const tint = { backgroundColor: 'color-mix(in srgb, var(--ui-primary-ink) 10%, var(--ui-surface-1))' }
  const theme = getComputedStyle(doc.documentElement)
  const hold = parseFloat(theme.getPropertyValue('--ui-motion-spin'))
  const effect = surface.animate(
    reduced ? [tint, tint] : [{}, { ...tint, offset: 0.12 }, { ...tint, offset: 0.45 }, {}],
    { duration: reduced ? hold : hold * 2, easing: theme.getPropertyValue('--ui-motion-standard').trim() },
  )
  flashes.set(doc, effect)
}
