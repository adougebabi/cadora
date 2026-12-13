import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { api } from '@/mock/api'
import type { Task } from '@/lib/types'
import '@/i18n'
import TaskPage from './task'

// Build-time only. Use the same page and query keys as the interactive detail route.
export async function renderTask(task: Task) {
  const { projectId, id, prototypeId } = task
  const client = new QueryClient()
  await Promise.all([
    client.fetchQuery({ queryKey: ['task', id], queryFn: () => api.task(id) }),
    client.fetchQuery({ queryKey: ['project', projectId], queryFn: () => api.project(projectId) }),
    client.fetchQuery({ queryKey: ['tasks', projectId], queryFn: () => api.tasks(projectId) }),
    client.fetchQuery({ queryKey: ['bots', projectId], queryFn: () => api.bots(projectId) }),
    client.fetchQuery({ queryKey: ['taskUsage', id], queryFn: () => api.taskUsage(id) }),
    client.fetchQuery({ queryKey: ['runs', id], queryFn: () => api.runs(id) }),
    client.fetchQuery({ queryKey: ['spaces'], queryFn: api.spaces }),
    client.fetchQuery({ queryKey: ['verification', id], queryFn: () => api.verification(id) }),
    prototypeId && client.fetchQuery({ queryKey: ['prototypeInfo', prototypeId], queryFn: () => api.prototypeInfo(prototypeId) }),
  ])

  const history = createMemoryHistory({ initialEntries: [`/p/${projectId}/task/${id}`] })
  history.createHref = path => '#' + path
  const root = createRootRoute()
  const detail = createRoute({ getParentRoute: () => root, path: '/p/$pid/task/$tid', component: TaskPage })
  const router = createRouter({
    routeTree: root.addChildren([detail]),
    history,
  })
  await router.load()
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <main><RouterProvider router={router} /></main>
      </QueryClientProvider>,
    )
  } finally {
    // Queries with a finite gcTime (e.g. run logs) leave garbage-collection timers behind, which would keep the
    // build process alive after the bundle is written; drop them once the page is rendered.
    client.clear()
  }
}
