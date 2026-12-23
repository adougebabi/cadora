import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { demoStorageKey } from '@/mock/config'
import { api } from './backend'
import { ApiError } from './http'
import { useLive } from './live'
import { backoffDelay } from './request'
import type { Overview, OverviewData } from './types'

/** Polling while change notifications are not arriving. */
const POLL_INTERVAL = 3_000
/** While they arrive, tasks/spaces/inbox/spend changes refresh the overview; this is only a safety net (C3: >30s). */
const LIVE_POLL_INTERVAL = 60_000
const MAX_RETRY_INTERVAL = 30_000
const REQUEST_TIMEOUT = 15_000
/** Failed first loads before a page shows its error state; until then it keeps the skeleton and retries quickly. */
const FIRST_LOAD_ATTEMPTS = 3

export const CurrentProject = createContext<string | undefined>(undefined)
export const recentProjectStorageKey = demoStorageKey('cadora.sidebar.project')

export function readRecentProject() {
  try { return sessionStorage.getItem(recentProjectStorageKey) ?? undefined } catch { return undefined }
}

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
  const live = useLive((s) => s.live)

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
    // Keep the last good summary when the person leaves the project's pages, so coming back shows it
    // at once instead of a blank first load that may fail.
    gcTime: Infinity,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: (query) => {
      const snap = query.state.data
      const failures = snap?.failures ?? 0
      // Nothing to show yet: retry soon (1s, 2s, 4s … with jitter) rather than backing off from the poll interval.
      if (failures > 0 && !snap?.data.tasks) return backoffDelay(failures - 1, 1_000, 8_000)
      if (failures > 0) return backoffDelay(failures, POLL_INTERVAL, MAX_RETRY_INTERVAL)
      return live ? LIVE_POLL_INTERVAL : POLL_INTERVAL
    },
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
  // A first load that failed once or twice is still loading: the next attempt is a second away.
  const stillTrying = data === undefined && (query.data?.failures ?? 0) < FIRST_LOAD_ATTEMPTS
  return {
    data,
    isPending: query.isPending || (stillTrying && !query.isError),
    isError: query.isError || (query.data !== undefined && data === undefined && !stillTrying),
    refetch: query.refetch,
  }
}
