import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './backend'
import { ApiError } from './http'
import type { Overview, OverviewData } from './types'

const POLL_INTERVAL = 3_000
const MAX_RETRY_INTERVAL = 30_000
const REQUEST_TIMEOUT = 8_000

export const OVERVIEW_KEY = 'overview'
export const overviewKey = (projectId?: string) => [OVERVIEW_KEY, projectId] as const

export interface OverviewSnapshot {
  data: Partial<OverviewData>
  failures: number
}

function readSegment<K extends keyof OverviewData>(response: Overview, key: K) {
  const segment = response.segments?.[key]
  return segment?.error ? undefined : (segment?.data ?? undefined)
}

function subscribeToVisibility(notify: () => void) {
  document.addEventListener('visibilitychange', notify)
  return () => document.removeEventListener('visibilitychange', notify)
}

export function useOverview(projectId?: string) {
  const client = useQueryClient()
  const visible = useSyncExternalStore(subscribeToVisibility, () => !document.hidden)

  useEffect(() => {
    if (projectId && !visible) void client.cancelQueries({ queryKey: overviewKey(projectId) })
  }, [client, projectId, visible])

  return useQuery({
    queryKey: overviewKey(projectId),
    queryFn: async (context): Promise<OverviewSnapshot> => {
      // Wait for Strict Mode's subscription replay before opting into cancellation on unsubscribe.
      await Promise.resolve()
      const signal = context.signal
      signal.throwIfAborted()
      const request = new AbortController()
      const abort = () => request.abort()
      signal.addEventListener('abort', abort, { once: true })
      const timeout = setTimeout(abort, REQUEST_TIMEOUT)
      const previous = () => client.getQueryData<OverviewSnapshot>(context.queryKey)
      try {
        const response = await api.overview(projectId!, request.signal)
        const tasks = readSegment(response, 'tasks')
        const spaces = readSegment(response, 'spaces')
        const spend = readSegment(response, 'spend')
        const inbox = readSegment(response, 'inbox')
        const prior = previous()
        return {
          data: {
            tasks: tasks ?? prior?.data.tasks,
            spaces: spaces ?? prior?.data.spaces,
            spend: spend ?? prior?.data.spend,
            inbox: inbox ?? prior?.data.inbox,
          },
          failures: tasks && spaces && spend && inbox ? 0 : (prior?.failures ?? 0) + 1,
        }
      } catch (error) {
        if (signal.aborted || (error instanceof ApiError && error.status === 401)) throw error
        const prior = previous()
        return { data: prior?.data ?? {}, failures: (prior?.failures ?? 0) + 1 }
      } finally {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
      }
    },
    enabled: !!projectId && visible,
    staleTime: 0,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: (query) =>
      Math.min(MAX_RETRY_INTERVAL, POLL_INTERVAL * 2 ** (query.state.data?.failures ?? 0)),
  })
}

export const OverviewContext = createContext<{
  projectId?: string
  waitingForProject: boolean
  query: ReturnType<typeof useOverview>
} | null>(null)

export function useOverviewSegment<K extends keyof OverviewData>(key: K, projectId?: string) {
  const overview = useContext(OverviewContext)
  if (!overview || (projectId && projectId !== overview.projectId) || (!overview.projectId && !overview.waitingForProject)) return null
  const { query } = overview
  const data = query.data?.data[key]
  return {
    data,
    isPending: query.isPending,
    isError: query.isError || (query.data !== undefined && data === undefined),
    refetch: query.refetch,
  }
}
