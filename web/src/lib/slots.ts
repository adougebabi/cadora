import { useSyncExternalStore } from 'react'
import { onlineManager, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/backend'
import type { Space } from '@/lib/types'

const subscribe = (notify: () => void) => onlineManager.subscribe(notify)

export function useSlotSnapshot() {
  const online = useSyncExternalStore(subscribe, () => onlineManager.isOnline())
  const query = useQuery({ queryKey: ['spaces'], queryFn: api.spaces, refetchInterval: 3000, retry: false })
  return { ...query, isError: !online || query.isError, data: online && !query.isError ? query.data : undefined }
}

export function projectRuns(spaces: Space[] | undefined, pid: string) {
  const sources = spaces?.filter(s => s.projects.includes(pid) || s.running?.some(r => r.projectId === pid))
  if (!sources?.length || sources.some(s => !s.running)) return undefined
  return sources.flatMap(s => s.running!.filter(r => r.projectId === pid))
}
