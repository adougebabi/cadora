import type { InboxItem } from './types'

// A chat page opened at #message-<id> brings that message into view (unfolding it if needed).
const PREFIX = 'message-'

export function messageHash(messageId: string) {
  return PREFIX + messageId
}

export function focusedMessageId(hash: string): string | undefined {
  return hash.startsWith(PREFIX) && hash.length > PREFIX.length ? hash.slice(PREFIX.length) : undefined
}

/**
 * Where a suggestion or plan in the inbox was raised: the project chat (PM direct chat or group) and the
 * message itself. Other items have no message source and keep their own 查看详情 route.
 */
export function inboxMessageTarget(item: InboxItem): { view: 'pm' | 'group'; projectId: string; messageId: string } | undefined {
  const source = item.source
  if (!source || (source.kind !== 'proposal' && source.kind !== 'plan') || !source.messageId) return
  const [view, projectId] = source.conversationId.split(':')
  if ((view !== 'pm' && view !== 'group') || !projectId) return
  return { view, projectId, messageId: source.messageId }
}
