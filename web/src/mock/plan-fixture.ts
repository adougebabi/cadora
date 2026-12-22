import type { Message } from '@/lib/types'

// Show an older message against the current task detail without adding a second demo card.
export function withHistoricalPlan(messages: Message[]): Message[] {
  if (new URLSearchParams(globalThis.location?.search).get('plan') !== 'historical') return messages
  return messages.map(message => {
    if (message.kind !== 'result' || message.id !== 'cad-plan-ready') return message
    return {
      ...message,
      planVersion: undefined,
      headline: '方案 v1 已完成，待确认',
      detail: '新增消息摘录表和接口。',
    }
  })
}
