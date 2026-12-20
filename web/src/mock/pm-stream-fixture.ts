import type { Message, TextMessage } from '@/lib/types'
import { demoNow } from './data'

const waitingReply: TextMessage = {
  id: 'cad-pm-awaiting-first-token',
  conversationId: 'pm:cadora',
  author: 'pm',
  at: demoNow,
  kind: 'text',
  text: '',
  streaming: true,
}

export function withPmStreamFixture(conversationId: string, messages: Message[]): Message[] {
  if (conversationId !== waitingReply.conversationId || !globalThis.matchMedia?.('(min-width: 1024px)').matches) return messages
  // The fixture stays at the bottom through seeded progress updates and gives way to a new user turn.
  if (messages.some(message => message.author === 'user' && message.at >= demoNow)) return messages
  return [...messages, { ...waitingReply, at: Math.max(demoNow, (messages.at(-1)?.at ?? 0) + 1) }]
}
