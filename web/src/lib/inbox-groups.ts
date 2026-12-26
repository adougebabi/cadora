import type { InboxItem, InboxKind } from './types'

// 需你拍板 = 待审提案、决策卡、待确认的原型/合并；异常与卡住 = 失败（重试上限、已回退、卡住）、额度受限、
// 被打回或卡住的决策；其余（节点离线、预算、欠账）是其他通知。收件箱和工作台的「今天」共用这一份分组。
export const decisionKinds = new Set<InboxKind>(['prototype', 'merge', 'decision', 'knowledge'])
export const exceptionKinds = new Set<InboxKind>(['failure', 'quota'])

export function exceptionStatus(item: InboxItem) {
  const copy = [item.title, item.detail].join(' ')
  if (/重试上限|[跑已]满\s*\d+\s*次|再给\s*\d+\s*次机会/.test(copy)) return '重试上限'
  if (/回退/.test(copy)) return '已回退'
  const rework = copy.match(/打回\s*(\d+)\s*次/)
  if (rework) return `已打回 ${rework[1]} 次`
  if (/卡住|阻塞|挂起|停在|暂停/.test(copy)) return '任务卡住'
}

export function inboxGroup(item: InboxItem) {
  if (exceptionKinds.has(item.kind) || (item.kind === 'decision' && exceptionStatus(item))) return 'exceptions'
  if (decisionKinds.has(item.kind)) return 'decisions'
}
