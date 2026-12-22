import i18n from '@/i18n'
import type { Task } from './types'

/** The bot doing the task's current step: the bot of its queued/running run (the verify bot while
 * verifying), else the owning bot. Display only — reassignment, quota, slots and search stay on botId. */
export function stageBotId(task: Pick<Task, 'botId' | 'runBotId'>): string | undefined {
  return task.runBotId || task.botId
}

/** Stage word to put before the bot name when the current run's bot is not the owning bot
 * (「验收 · 验收-2」); undefined when the owning bot is the one at work. */
export function stageLabel(task: Pick<Task, 'botId' | 'runBotId' | 'runKind'>): string | undefined {
  if (!task.runBotId || !task.runKind || task.runBotId === task.botId) return undefined
  const key = `runKind.${task.runKind}`
  return i18n.exists(key) ? i18n.t(key) : undefined
}
