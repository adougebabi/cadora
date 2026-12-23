import { useSyncExternalStore } from 'react'
import { onlineManager, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/backend'
import type { Bot, Space } from '@/lib/types'

const subscribe = (notify: () => void) => onlineManager.subscribe(notify)

export function useSlotSnapshot() {
  const online = useSyncExternalStore(subscribe, () => onlineManager.isOnline(), () => true)
  const query = useQuery({ queryKey: ['spaces'], queryFn: api.spaces, refetchInterval: 3000, retry: false })
  return { ...query, isError: !online || query.isError, data: online && !query.isError ? query.data : undefined }
}

export function projectRuns(spaces: Space[] | undefined, pid: string) {
  const sources = spaces?.filter(s => s.projects.includes(pid) || s.running?.some(r => r.projectId === pid))
  if (!sources?.length || sources.some(s => !s.running)) return undefined
  return sources.flatMap(s => s.running!.filter(r => r.projectId === pid))
}

export function hasUnknownRunOwners(space: Space) {
  const runs = space.running ?? []
  return runs.some(run => !run.projectId)
    || (space.slotsUsed != null && space.slotsUsed > runs.filter(run => run.kind !== 'integrate').length)
    || (space.mergeSlots?.used != null && space.mergeSlots.used > runs.filter(run => run.kind === 'integrate').length)
}

export function countProjectRuns(spaces: Space[] | undefined, projectId: string) {
  const sources = spaces?.filter(space => space.projects.includes(projectId)
    || space.runningByProject?.[projectId] != null || space.running?.some(run => run.projectId === projectId))
  if (!sources?.length) return null
  let count = 0
  for (const space of sources) {
    const reported = spaceProjectRunCount(space, projectId)
    if (reported == null) return null
    count += reported
  }
  return count
}

export function spaceProjectRunCount(space: Space, projectId: string) {
  const count = space.runningByProject?.[projectId]
  return count == null || (count === 0 && hasUnknownRunOwners(space)) ? null : count
}

/**
 * Per-bot slot rows. Each value is unknown only for the bot it belongs to: a run without botId makes only
 * the bot it names (by name) unknown, and a bot the spaces do not report on shows unknown limit and queue.
 */
export function projectSlots(spaces: Space[] | undefined, bots: Bot[] | undefined, pid: string) {
  const runs = projectRuns(spaces, pid)
  const team = bots?.filter(b => b.projectId === pid && !b.deleted && b.role !== 'pm' && (b.enabled || runs?.some(r => r.botId === b.id)))
  const unattributed = new Set(runs?.filter(r => !r.botId).map(r => r.bot))
  const rows = team?.map(bot => {
    const own = spaces?.find(s => s.id === bot.spaceId)
    // The same project data is on every space it runs on: prefer the bot's own space, else any that reports it.
    const entries = (spaces ?? []).flatMap(space => space.bots?.filter(e => e.id === bot.id).map(entry => ({ space, entry })) ?? [])
    const home = entries.find(e => e.space === own)
    const mine = home ?? entries[0]
    const limit = home ? (home.entry.limited ? home : undefined) : entries.find(e => e.entry.limited)
    const space = limit?.space ?? own ?? mine?.space
    const engine = limit
      ? limit.space.engines.find(e => e.name === limit.entry.engine && (!e.limitBot || e.limitBot === bot.id))
      : !entries.length ? own?.engines.find(e => e.name === bot.engine && (!e.limitBot || e.limitBot === bot.id)) : undefined
    const used = runs && !unattributed.has(bot.name) ? runs.filter(r => r.botId === bot.id).length : undefined
    const queued = mine?.entry.queued ?? own?.queuedByBot?.[bot.id]
      ?? spaces?.find(s => s.queuedByBot?.[bot.id] != null)?.queuedByBot?.[bot.id]
    return { bot, used, slotLimit: bot.slotLimit ?? mine?.entry.slotLimit, space, engine, queued, limited: limit != null || engine?.state === 'limited', until: engine?.until ?? limit?.entry.until }
  })
  const queue = rows?.length && rows.every(r => r.queued != null) ? rows.reduce((n,r) => n + r.queued!, 0) : undefined
  return { running: runs?.length, queued: queue, rows }
}
