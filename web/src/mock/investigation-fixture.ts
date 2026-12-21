import type { Message } from '@/lib/types'

// Exercise older reports without adding another investigation card to the demo.
export function withIncompleteInvestigation(messages: Message[]): Message[] {
  const query = new URLSearchParams(globalThis.location?.search)
  if (query.get('investigation') !== 'incomplete') return messages
  return messages.map(message => {
    if (message.kind !== 'investigation' || message.id !== 'cad-filter-investigation') return message
    return {
      ...message,
      report: { ...message.report, reproduction: undefined },
      routed: undefined,
    }
  })
}
