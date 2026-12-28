import '@/lib/page-chunks'
import './index.css'
import { StrictMode, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmDialog } from '@/components/patterns'
import { applyTheme, useUi } from '@/store/ui'
import { api, isMock } from '@/lib/backend'
import { installPressMotion } from '@/lib/motion'
import { ApiError } from '@/lib/http'
import { createTopicInvalidator, useMe } from '@/lib/queries'
import { clearSidebarCache } from '@/lib/sidebar-cache'
import { backoffDelay } from '@/lib/request'
import { isDegradedError } from '@/lib/degraded'
import { setLive } from '@/lib/live'
import LoginPage from '@/pages/login'
import { installChunkRecovery } from '@/lib/chunk-recovery'
import { restoreReloadDrafts, saveReloadDrafts } from '@/store/reload-drafts'
import type { Me } from '@/lib/types'
import { router } from './router'
import './i18n'

/** Failed reads retry a few times, 1s/2s/4s… apart with jitter (C4); only control-plane outages are retried, not 4xx. */
const MAX_RETRIES = 3
function shouldRetry(failures: number, error: unknown) {
  if (failures >= MAX_RETRIES) return false
  if (error instanceof DOMException && error.name === 'AbortError') return false
  return isDegradedError(error)
}

const queryCache = new QueryCache({
  onSuccess: (data, query) => {
    if (query.queryKey[0] === 'me' && data) restoreReloadDrafts((data as Me).user)
  },
  onError: (e) => {
    if (!(e instanceof ApiError) || e.status !== 401) return
    if (queryClient.getQueryData<Me>(['me'])) setSessionExpired(true)
    else signOutLocally()
  },
})
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetry,
      retryDelay: (attempt) => backoffDelay(attempt),
      // Change notifications keep the data current (T-90): an idle page does not refetch on its own (C3), and
      // coming back to the tab or the network refetches through the notification stream, not once per query.
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  },
  // A session that expired mid-use sends the person back to the login page.
  queryCache,
})
if (isMock) {
  const requests = (globalThis as typeof globalThis & { __cadoraMockRequests?: string[] }).__cadoraMockRequests
  queryCache.subscribe(event => {
    if (event.type === 'updated' && event.action.type === 'fetch') requests?.push(`query:${event.query.queryKey.map(String).join('/')}`)
  })
}

function signOutLocally() {
  clearSidebarCache()
  queryClient.setQueryData(['me'], null)
}

let sessionExpired = false
const expiredListeners = new Set<() => void>()
function setSessionExpired(next: boolean) {
  if (sessionExpired === next) return
  sessionExpired = next
  expiredListeners.forEach(listener => listener())
}
function useSessionExpired() {
  return useSyncExternalStore(listener => { expiredListeners.add(listener); return () => expiredListeners.delete(listener) }, () => sessionExpired)
}

function SessionExpiredDialog() {
  const expired = useSessionExpired()
  return (
    <ConfirmDialog open={expired} onOpenChange={open => { if (!open) setSessionExpired(false) }}
      title="登录已过期" description="重新登录后回到当前对话，未发送的草稿会保留。"
      cancelLabel="稍后" confirmLabel="重新登录" variant="primary"
      onConfirm={() => {
        saveReloadDrafts(queryClient.getQueryData<Me>(['me'])?.user)
        setSessionExpired(false)
        signOutLocally()
      }} />
  )
}

installChunkRecovery(() => saveReloadDrafts(queryClient.getQueryData<Me>(['me'])?.user))

/** Shows the login page until there is a session, then keeps the data live over server-sent events. */
function AuthGate({ children }: { children: ReactNode }) {
  const me = useMe()
  const signedIn = !!me.data
  useEffect(() => {
    if (!signedIn) return
    const invalidate = createTopicInvalidator(queryClient)
    const close = api.subscribe(invalidate, setLive)
    return () => {
      close()
      invalidate.dispose()
    }
  }, [signedIn])
  if (me.isPending) return <div className="min-h-svh bg-background" aria-busy />
  if (!signedIn) return <LoginPage />
  return <>{children}<SessionExpiredDialog /></>
}

function App() {
  useEffect(() => installPressMotion(document), [])
  const theme = useUi((s) => s.theme)
  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'system') return
    const m = window.matchMedia('(prefers-color-scheme: dark)')
    const fn = () => applyTheme('system')
    m.addEventListener('change', fn)
    const obs = new MutationObserver(fn)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      m.removeEventListener('change', fn)
      obs.disconnect()
    }
  }, [theme])
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delay={350}>
        <AuthGate>
          <RouterProvider router={router} />
        </AuthGate>
        <Toaster position="bottom-center" />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Installable app (PWA): the real server only; the published demo page runs inside a sandbox without it.
if (!isMock && 'serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}))
}
