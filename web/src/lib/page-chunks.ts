// Page chunks, shared with the router. main.tsx imports this module first, so the opened page's chunk starts
// downloading while the main bundle is still evaluating instead of after the router mounts; the page (and its header)
// then renders as soon as the session check is back. Paths mirror the routes in router.tsx.
export const pageChunks = {
  home: () => import('@/pages/home'),
  inbox: () => import('@/pages/inbox'),
  space: () => import('@/pages/space'),
  settings: () => import('@/pages/settings'),
  pm: () => import('@/pages/pm'),
  group: () => import('@/pages/group'),
  task: () => import('@/pages/task'),
  projectSettings: () => import('@/pages/project-settings'),
  newProject: () => import('@/pages/new-project'),
  setup: () => import('@/pages/setup'),
  proto: () => import('@/pages/proto'),
  history: () => import('@/pages/history'),
}

const byPath: [RegExp, keyof typeof pageChunks][] = [
  [/^\/$/, 'home'],
  [/^\/inbox$/, 'inbox'],
  [/^\/spaces$/, 'space'],
  [/^\/settings$/, 'settings'],
  [/^\/p\/[^/]+\/pm$/, 'pm'],
  [/^\/p\/[^/]+\/(?:group|knowledge|automations)$/, 'group'],
  [/^\/p\/[^/]+\/task\/[^/]+$/, 'task'],
  [/^\/p\/[^/]+\/settings$/, 'projectSettings'],
  [/^\/projects\/new$/, 'newProject'],
  [/^\/p\/[^/]+\/setup$/, 'setup'],
  [/^\/proto\/[^/]+$/, 'proto'],
  [/^\/p\/[^/]+\/history$/, 'history'],
]

if (typeof window !== 'undefined') {
  const path = (window.location.hash.replace(/^#/, '').split('?')[0] || '/').replace(/(.)\/$/, '$1')
  const page = byPath.find(([pattern]) => pattern.test(path))?.[1]
  // A failure is ignored here; the router reports it when it loads the route.
  if (page) pageChunks[page]().catch(() => {})
}
