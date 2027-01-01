import { redirect, createHashHistory, createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent as lazy, Outlet } from '@tanstack/react-router'
import { AppShell } from '@/components/layout'
import type { ComponentType } from 'react'
import { toast } from 'sonner'
import { RouteError, rememberComponentStack } from '@/components/layout/content-error'
import { loadRoute } from '@/lib/chunk-recovery'
import { pageChunks } from '@/lib/page-chunks'
import type { BoardStatusFilterKey } from '@/lib/board-counts'
import { groups } from '@/components/knowledge/rules'

export type BoardFilters = { status?: Exclude<BoardStatusFilterKey, 'all'>; q?: string; label?: string }
export type GroupChatFilters = { thread?: string; message?: string }
export type InboxFilter = 'pending' | 'all' | 'decisions' | 'exceptions' | 'notices' | 'handled'
export type KnowledgeFilter = 'all' | 'pending' | typeof groups[number][0] | 'archive'

const searchText = (value: unknown) => typeof value === 'string' && value ? value : undefined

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

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/',
  validateSearch: (s): { q?: string } => ({ q: searchText(s.q) }),
  component: lazyRouteComponent(pageChunks.home) })
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: '/inbox',
  // No filter means 待处理 (the default tab); one group alone stays reachable by its old link.
  validateSearch: (s): { filter?: Exclude<InboxFilter, 'pending'>; decision?: string } => ({
    filter: s.filter === 'all' || s.filter === 'decisions' || s.filter === 'exceptions' || s.filter === 'notices' || s.filter === 'handled'
      ? s.filter : undefined,
    decision: searchText(s.decision),
  }), component: lazyRouteComponent(pageChunks.inbox) })
const legacyInboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/p/cadora/inbox',
  beforeLoad: () => { throw redirect({ to: '/inbox', replace: true }) },
})
const spacesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/spaces', validateSearch: (s): { join?: true } => ({ join: s.join === true || s.join === 'true' ? true : undefined }), component: lazyRouteComponent(pageChunks.space) })
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', validateSearch: (s): { section?: 'engines' | 'model-tiers' | 'projects' } => ({
  section: s.section === 'engines' || s.section === 'model-tiers' || s.section === 'projects' ? s.section : undefined,
}), component: lazyRouteComponent(pageChunks.settings) })
const pmRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/pm', component: lazyRouteComponent(pageChunks.pm) })
const groupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/group', validateSearch: (s): { tab?: 'board' } & BoardFilters & GroupChatFilters => ({
  tab: s.tab === 'board' || s.tab === 'queue' ? 'board' : undefined,
  label: typeof s.label === 'string' && s.label.trim() ? s.label : undefined,
  status: s.status === 'intervention' || s.status === 'running' ? s.status : undefined,
  q: searchText(s.q),
  thread: searchText(s.thread),
  message: searchText(s.message),
}), component: lazyRouteComponent(pageChunks.group) })
const taskRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/task/$tid', component: lazyRouteComponent(pageChunks.task) })
export type ProjectSettingsTab = 'members' | 'workflow' | 'repository' | 'quota' | 'feedback'

const projectSettingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/settings', validateSearch: (s): { avatar?: string; bot?: string; botTab?: 'quota'; tab?: ProjectSettingsTab } => ({
  tab: s.tab === 'workflow' || s.tab === 'repository' || s.tab === 'quota' || s.tab === 'feedback' || s.tab === 'members' ? s.tab : undefined,
  avatar: typeof s.avatar === 'string' ? s.avatar : undefined,
  bot: typeof s.bot === 'string' ? s.bot : undefined,
  botTab: typeof s.bot === 'string' && s.botTab === 'quota' ? 'quota' : undefined,
}), component: lazyRouteComponent(pageChunks.projectSettings) })
const knowledgeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/knowledge',
  validateSearch: (s): { tab?: 'library'; doc?: string; filter?: Exclude<KnowledgeFilter, 'all'>; q?: string } => ({
    tab: s.tab === 'library' ? 'library' : undefined,
    doc: typeof s.doc === 'string' && s.doc ? s.doc : undefined,
    filter: s.filter === 'pending' || s.filter === 'archive' ? s.filter : groups.find(([value]) => value === s.filter)?.[0],
    q: searchText(s.q),
  }),
  component: lazyRouteComponent(pageChunks.group, 'KnowledgePage') })
const automationsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/automations',
  component: lazyRouteComponent(pageChunks.group, 'AutomationsPage') })
const historyRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/history', component: lazyRouteComponent(pageChunks.history) })
const newProjectRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/new', component: lazyRouteComponent(pageChunks.newProject) })
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/p/$pid/setup', component: lazyRouteComponent(pageChunks.setup) })
const protoRoute = createRoute({ getParentRoute: () => rootRoute, path: '/proto/$protoId', validateSearch: (s: Record<string, unknown>): { task?: string } => (typeof s.task === 'string' ? { task: s.task } : {}), component: lazyRouteComponent(pageChunks.proto) })

const routeTree = rootRoute.addChildren([homeRoute, inboxRoute, legacyInboxRoute, spacesRoute, settingsRoute, pmRoute, groupRoute, taskRoute, projectSettingsRoute, knowledgeRoute, automationsRoute, historyRoute, newProjectRoute, setupRoute, protoRoute])

function withMockScenario<T extends ReturnType<typeof createHashHistory>>(history: T): T {
  const preserve = (path: string) => {
    const scenario = new URLSearchParams(history.location.search).get('mock-scenario')
    if (!scenario) return path
    const hashIndex = path.indexOf('#')
    const base = hashIndex >= 0 ? path.slice(0, hashIndex) : path
    const hash = hashIndex >= 0 ? path.slice(hashIndex) : ''
    const queryIndex = base.indexOf('?')
    const pathname = queryIndex >= 0 ? base.slice(0, queryIndex) : base
    const params = new URLSearchParams(queryIndex >= 0 ? base.slice(queryIndex + 1) : '')
    if (params.has('mock-scenario')) return path
    params.set('mock-scenario', scenario)
    return `${pathname}?${params.toString()}${hash}`
  }
  const push = history.push.bind(history)
  const replace = history.replace.bind(history)
  history.push = (path, ...rest) => push(preserve(path), ...rest)
  history.replace = (path, ...rest) => replace(preserve(path), ...rest)
  return history
}

function createAppHistory() {
  try {
    return withMockScenario(createHashHistory())
  } catch {
    // Sandboxed prototype previews lack allow-same-origin, so Safari/WebKit blocks history.replaceState.
    const initial = typeof window !== 'undefined' && window.location.hash.startsWith('#') ? window.location.hash.slice(1) || '/' : '/'
    return withMockScenario(createMemoryHistory({ initialEntries: [initial] }))
  }
}

export const router = createRouter({
  routeTree,
  history: createAppHistory(),
  defaultPreload: 'intent',
  // Renders inside the root Outlet, so a crashing page only replaces the content area.
  defaultErrorComponent: RouteError,
  defaultOnCatch: rememberComponentStack,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
