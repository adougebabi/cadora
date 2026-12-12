import { createHashHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent as lazy, ErrorComponent, Outlet } from '@tanstack/react-router'
import { AppShell } from '@/components/layout'
import type { ComponentType } from 'react'
import { toast } from 'sonner'
import { ErrorState } from '@/components/common'
import { ChunkError, loadRoute, recoverChunk } from '@/lib/chunk-recovery'

function lazyRouteComponent<T extends Record<TKey, ComponentType>, TKey extends string = 'default'>(
  importer: () => Promise<T>,
  exportName?: TKey,
) {
  return lazy(() => loadRoute(importer, () => toast('连接中断，正在重连…', { id: 'route-offline' })), exportName)
}

// Hash history: the demo is served as static files, so deep links must not need server rewrites.
const rootRoute = createRootRoute({
  component: () => <AppShell><Outlet /></AppShell>,
})

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: lazyRouteComponent(() => import('@/pages/home')) })
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: '/inbox', component: lazyRouteComponent(() => import('@/pages/inbox')) })
const spacesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/spaces', component: lazyRouteComponent(() => import('@/pages/spaces')) })
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: lazyRouteComponent(() => import('@/pages/settings')) })
const pmRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/pm', component: lazyRouteComponent(() => import('@/pages/pm')) })
const groupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/group', validateSearch: (s: Record<string, unknown>): { tab?: 'board'; label?: string } => ({
  tab: s.tab === 'board' ? 'board' : undefined,
  label: typeof s.label === 'string' && s.label.trim() ? s.label : undefined,
}), component: lazyRouteComponent(() => import('@/pages/group')) })
const taskRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/task/$tid', component: lazyRouteComponent(() => import('@/pages/task')) })
const projectSettingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/settings', component: lazyRouteComponent(() => import('@/pages/project-settings')) })
const knowledgeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/knowledge',
  validateSearch: (s: Record<string, unknown>): { tab?: 'library' | 'history' } => ({
    tab: s.tab === 'library' || s.tab === 'history' ? s.tab : undefined,
  }),
  component: lazyRouteComponent(() => import('@/pages/group'), 'KnowledgePage') })
const newProjectRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/new', component: lazyRouteComponent(() => import('@/pages/new-project')) })
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/setup', component: lazyRouteComponent(() => import('@/pages/setup')) })
const protoRoute = createRoute({ getParentRoute: () => rootRoute, path: '/proto/$protoId', validateSearch: (s: Record<string, unknown>): { task?: string } => (typeof s.task === 'string' ? { task: s.task } : {}), component: lazyRouteComponent(() => import('@/pages/proto')) })

const routeTree = rootRoute.addChildren([homeRoute, inboxRoute, spacesRoute, settingsRoute, pmRoute, groupRoute, taskRoute, projectSettingsRoute, knowledgeRoute, newProjectRoute, setupRoute, protoRoute])

export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  defaultPreload: 'intent',
  defaultErrorComponent: ({ error }) => error instanceof ChunkError
    ? <ErrorState title={error.message} detail="请稍后刷新页面再试。" retry="刷新页面" onRetry={() => void recoverChunk(true)} />
    : <ErrorComponent error={error} />,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
