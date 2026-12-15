import type { Message, ProgressMessage } from './types'

export function isThinking(message: Message): message is ProgressMessage {
  return message.kind === 'progress' && !message.done && !message.replyNotice && !message.replyStatus &&
    !(Array.isArray(message.steps) && message.steps.some(step => step?.state === 'interrupted'))
}

export function currentThinkingStep({ steps }: ProgressMessage) {
  if (!Array.isArray(steps)) return undefined
  return steps.find(step => step?.state === 'active' && typeof step.label === 'string' && step.label.trim())?.label.trim()
}
