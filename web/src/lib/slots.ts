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

export function projectSlots(spaces: Space[] | undefined, bots: Bot[] | undefined, pid: string) {
  const runs = projectRuns(spaces, pid)
  const team = bots?.filter(b => b.projectId === pid && !b.deleted && b.role !== 'pm' && (b.enabled || runs?.some(r => r.botId === b.id)))
  const rows = team?.map(bot => {
    const space = spaces?.find(s => s.id === bot.spaceId)
    const engine = space?.engines.find(e => e.name === bot.engine && (!e.limitBot || e.limitBot === bot.id))
    const used = runs?.every(r => r.botId) ? runs.filter(r => r.botId === bot.id).length : undefined
    return { bot, used, space, engine, queued: space?.queuedByBot?.[bot.id] }
  })
  const queue = rows?.length && rows.every(r => r.queued != null) ? rows.reduce((n,r) => n + r.queued!, 0) : undefined
  return { running: runs?.length, queued: queue, rows }
}
