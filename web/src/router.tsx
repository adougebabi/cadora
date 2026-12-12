import { createHashHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet } from '@tanstack/react-router'
import { PreviewAwareShell } from '@/components/layout'
import { isMock } from '@/lib/backend'

// Hash history: the demo is served as static files, so deep links must not need server rewrites.
const rootRoute = createRootRoute({
  component: () => <PreviewAwareShell><Outlet /></PreviewAwareShell>,
})

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: lazyRouteComponent(() => import('@/pages/home')) })
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: '/inbox', component: lazyRouteComponent(() => import('@/pages/inbox')) })
const spacesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/spaces', component: lazyRouteComponent(() => import('@/pages/spaces')) })
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: lazyRouteComponent(() => import('@/pages/settings')) })
const pmRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/pm', component: lazyRouteComponent(() => import('@/pages/pm')) })
const groupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/group', validateSearch: (s: Record<string, unknown>): { tab?: 'board' } => (s.tab === 'board' ? { tab: 'board' } : {}), component: lazyRouteComponent(() => import('@/pages/group')) })
const taskRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/task/$tid', component: lazyRouteComponent(() => import('@/pages/task')) })
const projectSettingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/settings', component: lazyRouteComponent(() => import('@/pages/project-settings')) })
const knowledgeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/knowledge', component: lazyRouteComponent(() => import('@/pages/knowledge')) })
const newProjectRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/new', component: lazyRouteComponent(() => import('@/pages/new-project')) })
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/setup', component: lazyRouteComponent(() => import('@/pages/setup')) })
const protoRoute = createRoute({ getParentRoute: () => rootRoute, path: '/proto/$protoId', validateSearch: (s: Record<string, unknown>): { task?: string } => (typeof s.task === 'string' ? { task: s.task } : {}), component: lazyRouteComponent(() => import('@/pages/proto')) })

const frameworkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/t-59',
  validateSearch: (search: Record<string, unknown>) => ({
    tab: search.tab === 'chat' ? 'chat' as const : undefined,
    theme: search.theme === 'light' ? 'light' as const : undefined,
    filter: typeof search.filter === 'string' ? search.filter : undefined,
    q: typeof search.q === 'string' ? search.q : undefined,
    thread: typeof search.thread === 'string' ? search.thread : undefined,
    nav: search.nav === 'open' ? 'open' as const : undefined,
  }),
  component: lazyRouteComponent(() => import('@/pages/framework')),
})

const routeTree = rootRoute.addChildren([homeRoute, inboxRoute, spacesRoute, settingsRoute, pmRoute, groupRoute, taskRoute, projectSettingsRoute, knowledgeRoute, newProjectRoute, setupRoute, protoRoute, ...(isMock ? [frameworkRoute] : [])])

export const router = createRouter({ routeTree, history: createHashHistory(), defaultPreload: 'intent' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
