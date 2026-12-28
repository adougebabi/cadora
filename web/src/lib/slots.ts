import { useSyncExternalStore } from 'react'
import { onlineManager, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/backend'
import type { Bot, SlotRun, Space } from '@/lib/types'

const subscribe = (notify: () => void) => onlineManager.subscribe(notify)

export function useSlotSnapshot() {
  const online = useSyncExternalStore(subscribe, () => onlineManager.isOnline(), () => true)
  const query = useQuery({ queryKey: ['spaces'], queryFn: api.spaces, refetchInterval: 3000, retry: false })
  return { ...query, isError: !online || query.isError, data: online && !query.isError ? query.data : undefined }
}

export function projectRuns(spaces: Space[] | undefined, pid: string) {
  const sources = spaces?.filter(s => s.projects.includes(pid) || s.running?.some(r => slotRunProjectId(r) === pid))
  if (!sources?.length || sources.some(s => !s.running)) return undefined
  return sources.flatMap(s => s.running!.filter(r => slotRunProjectId(r) === pid))
}

export function slotRunProjectId(run: SlotRun) {
  return run.projectKnown === false ? undefined : run.projectId || undefined
}

export function hasUnknownRunOwners(space: Space) {
  const runs = space.running ?? []
  return (space.runningUnknown != null && space.runningUnknown > 0)
    || runs.some(run => !slotRunProjectId(run))
    || (space.slotsUsed != null && space.slotsUsed > runs.filter(run => run.kind !== 'integrate').length)
    || (space.mergeSlots?.used != null && space.mergeSlots.used > runs.filter(run => run.kind === 'integrate').length)
}

/**
 * A project's running tasks in Bot slots on all its spaces. Merges have their own slots and are left out, so the
 * number matches 在用 of the shares. Null (shown as unknown) when a space cannot tell.
 */
export function countProjectWorkers(spaces: Space[] | undefined, projectId: string) {
  const sources = spaces?.filter(space => space.projects.includes(projectId)
    || space.runningByProject?.[projectId] != null || space.running?.some(run => slotRunProjectId(run) === projectId))
  if (!sources?.length) return null
  let count = 0
  for (const space of sources) {
    // The API lists only projects with runs; a missing one is 0 only when no run's project is unknown.
    const workers = space.runningByProject?.[projectId] ?? (space.runningByProject && space.runningUnknown === 0 ? 0 : null)
    if (workers == null) return null
    count += workers
  }
  return count
}

export function spaceProjectRunCount(space: Space, projectId: string) {
  const counts = space.runningByProject
  if (!counts) return null
  // The API lists only projects with attributed worker runs and counts unattributed workers separately.
  const workers = Object.hasOwn(counts, projectId) ? counts[projectId] : space.runningUnknown != null ? 0 : null
  if (workers == null || (!space.running && space.mergeSlots?.used !== 0)) return null
  const merges = space.running?.filter(run => run.kind === 'integrate' && slotRunProjectId(run) === projectId).length ?? 0
  const count = workers + merges
  return count === 0 && hasUnknownRunOwners(space) ? null : count
}

/**
 * Worker slots on the project's spaces, split into this project's runs and the slots other projects occupy
 * (T-744). Undefined (shown as unknown) when a space does not report the split.
 */
export function projectOccupancy(spaces: Space[] | undefined, pid: string) {
  const sources = spaces?.filter(s => s.projects.includes(pid) || s.running?.some(r => slotRunProjectId(r) === pid))
  if (!sources?.length) return undefined
  let own = 0, others = 0, unknown = 0
  for (const s of sources) {
    if (!s.runningByProject || s.runningUnknown == null) return undefined
    for (const [id, n] of Object.entries(s.runningByProject)) {
      if (n == null) return undefined
      if (id === pid) own += n
      else others += n
    }
    unknown += s.runningUnknown
  }
  return { own, others, unknown }
}

/** What 当前可用 means, said once next to the numbers. */
export const availableNote = '「当前可用」是这个项目现在最多能占几个槽位，已包含在用的'

/** One project's slots on one space. A value the server did not report is undefined and shows as 未知, never as 0. */
export interface SpaceShare {
  space: Space
  running?: number
  available?: number
  slots?: number
  /** Slots other projects occupy: only how many, not which projects. */
  others?: number
  /** Occupied slots whose project cannot be told. */
  unattributed?: number
}

/**
 * A project's slots on every space it uses. The board and the space page both read this, so they always agree.
 * Undefined while there is no space data.
 */
export function projectSpaceShares(spaces: Space[] | undefined, pid: string): SpaceShare[] | undefined {
  return spaces?.filter(space => space.projects.includes(pid) || space.projectShares?.some(share => share.projectId === pid)
    || space.running?.some(run => run.kind !== 'integrate' && slotRunProjectId(run) === pid)).map(space => {
    const own = space.projectShares?.find(share => share.projectId === pid)
    const counts = space.runningByProject && Object.entries(space.runningByProject).filter(([id]) => id !== pid).map(([, count]) => count)
    const known = space.state === 'online' && counts?.every(count => count != null)
    return {
      space,
      running: own?.running ?? undefined,
      available: own?.available ?? undefined,
      slots: space.slots ?? undefined,
      others: known ? counts!.reduce<number>((sum, count) => sum + count!, 0) : undefined,
      unattributed: space.runningUnknown ?? undefined,
    }
  })
}

/** The project a slot run belongs to, for display: its name, or 未知 when it cannot be told. */
export function runProjectLabel(run: SlotRun, projectName?: (id: string) => string | undefined) {
  const pid = slotRunProjectId(run)
  return pid ? run.projectName || projectName?.(pid) || pid : '未知'
}

/**
 * Per-bot slot rows. Each value is unknown only for the bot it belongs to: a run without botId makes only
 * the bot it names (by name) unknown, and a bot the spaces do not report on shows unknown share and queue.
 * A bot's share counts only on the space it is bound to, and only when that space reports its project's share.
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
    const share = own?.projectShares?.some(item => item.projectId === pid) ? home?.entry.slotLimit : undefined
    return { bot, used, share, bound: own, space, engine, queued, limited: limit != null || engine?.state === 'limited', until: engine?.until ?? limit?.entry.until }
  })
  const queue = rows?.length && rows.every(r => r.queued != null) ? rows.reduce((n,r) => n + r.queued!, 0) : undefined
  // Integrations use the separate merge slots and must not inflate the Bot slot summary.
  return { running: runs?.filter(run => run.kind !== 'integrate').length, queued: queue, rows }
}
