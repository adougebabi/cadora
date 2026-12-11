import { createHashHistory, createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, redirect } from '@tanstack/react-router'
import { isMock } from '@/lib/backend'
import { BOARD_LANES, type BoardLaneKey } from '@/lib/queue'
import type { ChatFilter } from '@/pages/group'
import { AppShell } from '@/components/layout'

// Hash history: the demo is served as static files, so deep links must not need server rewrites.
const rootRoute = createRootRoute({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
})

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: () => {
  if (isMock) throw redirect({ to: '/p/$pid/group', params: { pid: 'cc' }, search: { tab: 'board' }, replace: true })
}, component: lazyRouteComponent(() => import('@/pages/home')) })
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: '/inbox', component: lazyRouteComponent(() => import('@/pages/inbox')) })
const spacesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/spaces', component: lazyRouteComponent(() => import('@/pages/spaces')) })
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: lazyRouteComponent(() => import('@/pages/settings')) })
const pmRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/pm', component: lazyRouteComponent(() => import('@/pages/pm')) })
const groupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/group', validateSearch: (s: Record<string, unknown>): { tab?: 'board'; lane?: BoardLaneKey; messages?: ChatFilter; theme?: 'light' | 'dark'; nav?: 'open' } => ({
  ...(s.tab === 'board' && { tab: s.tab }),
  ...(BOARD_LANES.some(({ key }) => key === s.lane) && { lane: s.lane as BoardLaneKey }),
  ...((s.messages === 'dispatch' || s.messages === 'output' || s.messages === 'verify') && { messages: s.messages }),
  ...((s.theme === 'light' || s.theme === 'dark') && { theme: s.theme }),
  ...(s.nav === 'open' && { nav: s.nav }),
}), component: lazyRouteComponent(() => import('@/pages/group')) })
const taskRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/task/$tid', component: lazyRouteComponent(() => import('@/pages/task')) })
const projectSettingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/settings', component: lazyRouteComponent(() => import('@/pages/project-settings')) })
const knowledgeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/knowledge', component: lazyRouteComponent(() => import('@/pages/knowledge')) })
const newProjectRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/new', component: lazyRouteComponent(() => import('@/pages/new-project')) })
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/setup', component: lazyRouteComponent(() => import('@/pages/setup')) })
const protoRoute = createRoute({ getParentRoute: () => rootRoute, path: '/proto/$protoId', validateSearch: (s: Record<string, unknown>): { task?: string } => (typeof s.task === 'string' ? { task: s.task } : {}), component: lazyRouteComponent(() => import('@/pages/proto')) })

const routeTree = rootRoute.addChildren([homeRoute, inboxRoute, spacesRoute, settingsRoute, pmRoute, groupRoute, taskRoute, projectSettingsRoute, knowledgeRoute, newProjectRoute, setupRoute, protoRoute])

// A preview embedded as srcdoc has an opaque origin and cannot replace its browser history URL.
const history = isMock && window.location.href === 'about:srcdoc' ? createMemoryHistory() : createHashHistory()

export const router = createRouter({ routeTree, history, defaultPreload: 'intent' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
