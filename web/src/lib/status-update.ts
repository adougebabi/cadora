import type { EventMessage, Message, TextMessage } from './types'

export function isUpdate(m?: Message): m is EventMessage | TextMessage {
  if (!m || !/^(group|pm):/.test(m.conversationId) || m.author === 'user') return false
  if (m.kind === 'event') return !m.handoff && !m.quota
  if (m.kind !== 'text') return false
  if (m.author === 'system' || m.system === true) return true
  // Patrol reports predating the system flag were sent as ordinary bot text.
  return m.conversationId.startsWith('group:') && m.author.startsWith('bot:') &&
    /^我清理了 \d+ 个(?:残留进程|工作目录|临时分支|依赖缓存).*，释放(?:了 \d+ 字节空间|的空间大小未知)。$/.test(m.text)
}

export function withStatusUpdateDefaults(message: Message): Message {
  if (!isUpdate(message) || message.quota || (message.kind === 'text' && (message.draftState || message.decisionId))) {
    return message
  }
  const { level, statusSummary } = message
  const validLevel = level === 'milestone' || level === 'abnormal' || level === 'process'
  const validSummary = typeof statusSummary === 'string' && statusSummary.trim() !== ''
  if (validLevel && validSummary) return message
  return {
    ...message,
    level: validLevel ? level : 'process',
    statusSummary: validSummary ? statusSummary : undefined,
  }
}
