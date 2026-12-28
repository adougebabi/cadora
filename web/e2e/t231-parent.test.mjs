import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { BOARD_LANES, laneTasks, projectActivity, runningTaskCount, blockedReason } from '../src/lib/queue.ts'
import { fixture } from './t231-fixture.mjs'

test('C1–C3、C5 当子任务流转时，应只移动父卡片且不增加运行数', () => {
  const [parent, done, child] = fixture
  for (const state of ['ready', 'developing', 'verifying', 'awaiting_merge', 'integrating', 'parked', 'canceled', 'done']) {
    const tasks = [parent, done, { ...child, state }]
    const lanes = BOARD_LANES.flatMap(({ key }) => laneTasks(tasks, key).map(t => [key, t.id]))
    assert.deepEqual(lanes, [[state === 'done' || state === 'canceled' ? 'done' : 'doing', parent.id], ...(state === 'canceled' ? [['canceled', child.id]] : [])])
    assert.equal(projectActivity(tasks).running, runningTaskCount(tasks.slice(1)))
    assert.equal(parent.state, 'triage')
  }
  assert.equal(blockedReason({ state: 'canceled' }), '')
  const canceled = [parent, { ...child, state: 'canceled', parkedReason: '改用分层头像' }]
  assert.deepEqual(laneTasks(canceled, 'doing'), [])
  assert.equal(laneTasks(canceled, 'done')[0].id, parent.id)
  assert.deepEqual(laneTasks([{ ...parent, state: 'canceled' }, child], 'doing'), [])
})

test('C1、C3–C5 当仅一个子任务匹配标签时，应显示完整父卡片和各子任务状态', async t => {
  const server = await createServer({
    configFile: false, resolve: { alias: { '@': resolve(import.meta.dirname, '../src') } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  await server.ssrLoadModule('/src/i18n.ts')
  const { TaskBoard } = await server.ssrLoadModule('/src/components/task/index.tsx')
  const tasks = fixture.map(task => task.state === 'done' ? { ...task, labels: ['收藏'] } : task)
  const root = createRootRoute({ component: () => h(TaskBoard, { tasks, projectId: 'cc', bots: [], filters: { label: '收藏' }, onFiltersChange: () => {} }) })
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ['/'] }) })
  await router.load()
  globalThis.sessionStorage = { getItem: () => 'open' }
  t.after(() => { delete globalThis.sessionStorage })
  const html = renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(RouterProvider, { router })))
  assert.match(html, /data-lane="doing".*data-task-id="T-206"/s)
  assert.equal(html.match(/data-task-id=/g)?.length, 1)
  assert.match(html, /data-subtask-progress="1\/4"/)
  assert.match(html, /同步检查失败/)
  assert.doesNotMatch(html, /本期暂缓导出|收藏导出/)
  assert.match(html, /data-subtask-id="T-208".*验收中/s)
  assert.match(html, /data-subtask-id="T-209".*合并中/s)
})

test('当子任务都已收尾但父任务仍在等依赖时，应留在进行中', () => {
  const [parent, done] = fixture
  const tasks = [{ ...parent, deps: ['T-1'] }, done, fixture.at(-1)]
  assert.equal(laneTasks(tasks, 'doing')[0].id, parent.id)
  assert.equal(laneTasks(tasks, 'done').length, 0)
})
