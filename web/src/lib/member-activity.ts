import { isRunningTask } from '@/lib/queue'
import type { Bot, Task } from '@/lib/types'

/** How long ago something counts as 「刚刚完成」. */
export const RECENT_MS = 6 * 60 * 60 * 1000
export const waitingStates = new Set<Task['state']>(['awaiting_approval', 'awaiting_merge'])

export type MemberGroup = 'working' | 'waiting' | 'done' | 'idle'
export type MemberActivity = { bot: Bot; group: MemberGroup; task?: Task }

const ownedBy = (bot: Bot) => (task: Task) => (task.runBotId ?? task.botId) === bot.id || task.botId === bot.id

/**
 * What each member is doing, one rule for every place that says it: the 工作台's "N 人在工作", the members panel
 * groups, the members pill and the profile card's current task. A member works only on a task that is actually
 * running — a stale currentTaskId on a finished, paused or parked task does not count. Without tasks loaded, the
 * bot's own status is the only signal.
 */
export function memberActivity(bots: Bot[], tasks: Task[] | undefined, now = Date.now()): MemberActivity[] {
  return bots.map(bot => {
    if (!tasks) return { bot, group: bot.status === 'working' ? 'working' : 'idle' }
    const mine = tasks.filter(ownedBy(bot)).filter(task => task.kind !== 'parent')
    const pointed = mine.find(task => task.id === bot.currentTaskId)
    const running = (pointed && isRunningTask(pointed) ? pointed : undefined) ?? mine.find(isRunningTask)
    if (running) return { bot, group: 'working', task: running }
    const waiting = mine.find(task => waitingStates.has(task.state))
    if (waiting) return { bot, group: 'waiting', task: waiting }
    const done = mine.filter(task => task.state === 'done' && now - task.updatedAt < RECENT_MS).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (done) return { bot, group: 'done', task: done }
    return { bot, group: 'idle' }
  })
}

export function workingCount(bots: Bot[], tasks: Task[] | undefined) {
  return memberActivity(bots, tasks).filter(entry => entry.group === 'working').length
}

/** The task a member's profile shows as current: the running one, else the one waiting on you. */
export function currentTaskOf(bot: Bot, tasks: Task[]): Task | undefined {
  const [entry] = memberActivity([bot], tasks)
  return entry.group === 'working' || entry.group === 'waiting' ? entry.task : undefined
}
