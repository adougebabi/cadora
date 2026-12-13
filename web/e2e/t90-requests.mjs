// vite build && node e2e/t90-requests.mjs [--quick]
// T-90: request dedup, debounced event refresh, idle quiet, retry backoff, one events stream per browser, run log cache.
// The API is mocked with a delay so overlapping requests would show; /api/v1/events is a scripted fake EventSource.
import { chromium, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const quick = process.argv.includes('--quick')
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url)))
// http://localhost is a secure context (Web Locks); a plain host is not (localStorage lease).
const origin = process.env.T90_ORIGIN ?? 'http://cadora.test'
const project = { ...seed.projects[0], name: 'cadora' }
const bots = seed.bots.filter(b => b.projectId === 'cc')
const now = Date.now()
const tasks = [74, 72].map((n, i) => ({
  id: 'T-' + n, projectId: 'cc', kind: 'dev', title: '任务 ' + n, state: 'developing',
  botId: 'cc-dev-' + (1 + i), flags: [], criteria: [], deps: [], updatedAt: now, reworkCount: 0,
}))
const runs = [
  { id: 'R-1', taskId: 'T-74', kind: 'dev', botId: 'cc-dev-1', spaceId: 'vps-a', engine: 'Codex', state: 'succeeded', startedAt: now - 600_000, endedAt: now - 300_000, summary: '第一次', minutes: 5 },
  { id: 'R-2', taskId: 'T-74', kind: 'verify', botId: 'cc-dev-1', spaceId: 'vps-a', engine: 'Codex', state: 'failed', startedAt: now - 200_000, endedAt: now - 100_000, summary: '第二次', minutes: 2 },
]
const pmMessages = [
  { id: 'm1', conversationId: 'pm:cc', author: 'user', kind: 'text', at: now - 120_000, text: '拆一下' },
  { id: 'm2', conversationId: 'pm:cc', author: 'pm', kind: 'progress', at: now - 100_000, done: true, summary: '拆成了两个任务', steps: [
    { label: '读需求', state: 'done' }, { label: '拆任务', state: 'done' }, { label: '派工', state: 'done' },
  ] },
  { id: 'm3', conversationId: 'pm:cc', author: 'pm', kind: 'text', at: now - 90_000, text: '好了，T-74 和 T-72' },
]
const api = {
  '/me': { user: 'demo', csrf: '' },
  '/conversations': [{ id: 'group:cc', projectId: 'cc', kind: 'group', title: 'cadora', unread: 0 }, { id: 'pm:cc', projectId: 'cc', kind: 'pm', title: 'PM', unread: 0 }],
  '/bots': bots,
  '/projects': [project],
  '/projects/cc': project,
  '/projects/cc/bots': bots,
  '/projects/cc/tasks': tasks,
  '/projects/cc/overview': { segments: { tasks: { data: tasks }, spaces: { data: seed.spaces }, inbox: { data: [] }, spend: { data: {} } } },
  '/conversations/pm:cc/messages': pmMessages,
  '/tasks/T-74': tasks[0],
  '/tasks/T-74/runs': runs,
  '/tasks/T-74/verification': { checks: [], screenshots: [] },
  '/runs/R-1/log': { lines: ['run one'] },
  '/runs/R-2/log': { lines: ['run two'] },
  '/spaces': seed.spaces,
}

// A fake EventSource: counts connections per page and lets the test send events into the tab holding it.
const fakeEventSource = () => {
  window.__streams = 0
  window.__open = []
  class FakeES extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 2
    constructor(url) {
      super()
      this.url = url
      this.readyState = 0
      window.__streams++
      window.__open.push(this)
      setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')) }, 20)
    }
    close() {
      this.readyState = 2
      window.__open = window.__open.filter(s => s !== this)
    }
    emit(type, data) {
      this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }))
    }
  }
  window.EventSource = FakeES
  window.__emit = (topics) => window.__open.forEach(s => s.emit('change', topics))
  window.__ping = () => window.__open.forEach(s => s.emit('ping', {}))
  setInterval(() => window.__ping(), 20_000)
}

const log = []
let active = new Map()
let maxActive = new Map()
const failing = new Map()
const tabIds = new Map()

async function setup(context) {
  await context.addInitScript(fakeEventSource)
  if (process.env.T90_TRACE) await context.addInitScript(() => localStorage.setItem('cadora:trace-requests', '1'))
  await context.route(origin + '/**', async route => {
    const { pathname } = new URL(route.request().url())
    if (!pathname.startsWith('/api/v1/')) return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname) })
    const path = decodeURIComponent(pathname.slice('/api/v1'.length))
    const method = route.request().method()
    log.push({ path, method, at: Date.now() })
    if (method !== 'GET') return route.fulfill({ json: {} })
    // Per tab, like the browser's network panel.
    const owner = route.request().frame()?.page()
    if (owner && !tabIds.has(owner)) tabIds.set(owner, tabIds.size + 1)
    const key = `tab${tabIds.get(owner) ?? 0} ${path}`
    active.set(key, (active.get(key) ?? 0) + 1)
    maxActive.set(key, Math.max(maxActive.get(key) ?? 0, active.get(key)))
    await new Promise(r => setTimeout(r, 250))
    active.set(key, active.get(key) - 1)
    if (failing.has(path)) return route.fulfill({ status: 500, json: { error: { code: 'X', message: 'down' } } }).catch(() => {})
    return route.fulfill({ json: api[path] ?? [] }).catch(() => {})
  })
}

const since = t => log.filter(r => r.at >= t && r.method === 'GET')
const countBy = list => list.reduce((m, r) => m.set(r.path, (m.get(r.path) ?? 0) + 1), new Map())
const settle = async (ms = 1500) => {
  // Wait at least `ms`, then until no request has started for `ms`.
  await new Promise(r => setTimeout(r, ms))
  for (;;) {
    const last = log.at(-1)?.at ?? 0
    const wait = last + ms - Date.now()
    if (wait <= 0) return
    await new Promise(r => setTimeout(r, wait))
  }
}

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  await setup(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  if (process.env.T90_TRACE) page.on('console', m => console.log('  console', m.text().slice(0, 200)))

  // Cold start on the PM page.
  const t0 = Date.now()
  await page.goto(origin + '/#/p/cc/pm')
  await expect(page.getByText('好了，')).toBeVisible()
  await settle()
  const cold = countBy(since(t0))
  console.log('cold start requests', since(t0).length, Object.fromEntries(cold))
  for (const [path, n] of cold) expect(n, `cold start: ${path} requested ${n} times`).toBeLessThanOrEqual(1)

  // C2: a burst of notifications becomes one refresh, 300–500ms after the first, each endpoint at most once.
  const t1 = Date.now()
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) {
      window.__emit(i % 2 ? ['tasks', 'messages'] : ['bots', 'messages', 'inbox'])
      await new Promise(r => setTimeout(r, 30))
    }
  })
  await settle()
  const burst = since(t1)
  console.log('burst refresh', burst.map(r => `${r.path} +${r.at - t1}ms`))
  expect(burst.length).toBeGreaterThan(0)
  for (const [path, n] of countBy(burst)) expect(n, `burst: ${path} requested ${n} times`).toBe(1)
  expect(Math.min(...burst.map(r => r.at - t1))).toBeGreaterThanOrEqual(300)
  expect(Math.min(...burst.map(r => r.at - t1))).toBeLessThan(800)
  // Topics the PM page does not show: nothing is fetched.
  const t1b = Date.now()
  await page.evaluate(() => window.__emit(['spaces']))
  await page.waitForTimeout(1200)
  const unrelated = since(t1b).map(r => r.path)
  console.log('spaces change on PM page', unrelated)
  expect(unrelated.filter(p => p === '/spaces')).toEqual([])

  // C6: opening PM's steps fetches nothing.
  const t2 = Date.now()
  await page.getByTestId('thinking-toggle').click()
  await expect(page.getByTestId('thinking-steps')).toBeVisible()
  await page.getByTestId('thinking-toggle').click()
  await page.getByTestId('thinking-toggle').click()
  await page.waitForTimeout(1000)
  expect(since(t2).map(r => r.path), 'toggling PM steps').toEqual([])

  // C3: idle for 35s, nothing is requested again.
  if (!quick) {
    const t3 = Date.now()
    await page.waitForTimeout(35_000)
    const idle = since(t3).map(r => r.path)
    console.log('idle 35s requests', idle)
    expect(idle).toEqual([])
  }

  // C5: more tabs share the one stream.
  const page2 = await context.newPage()
  await page2.goto(origin + '/#/p/cc/group')
  const page3 = await context.newPage()
  await page3.goto(origin + '/#/p/cc/pm')
  await expect(page3.getByText('好了，')).toBeVisible()
  await page3.waitForTimeout(1000)
  const streams = async () => Promise.all([page, page2, page3].filter(p => !p.isClosed()).map(p => p.evaluate(() => window.__open.length)))
  console.log('open streams per tab', await streams())
  expect((await streams()).reduce((a, b) => a + b, 0)).toBe(1)
  // A change on the holder's stream reaches the other tabs.
  const t4 = Date.now()
  await page.evaluate(() => window.__emit(['messages']))
  await page.waitForTimeout(1200)
  const forwarded = since(t4).filter(r => r.path === '/conversations/pm:cc/messages').length
  console.log('pm messages fetched after one change with 2 PM tabs', forwarded)
  expect(forwarded).toBeGreaterThanOrEqual(1)
  // Closing the holder hands the stream to another tab.
  await page.close()
  await expect.poll(async () => (await streams()).reduce((a, b) => a + b, 0)).toBe(1)
  console.log('after closing holder', await streams())
  await page2.close()
  await page3.close()

  // C6 on the task page: opening a run row fetches only its log, once.
  const page4 = await context.newPage()
  await page4.goto(origin + '/#/p/cc/task/T-74')
  await expect(page4.getByText('第一次')).toBeVisible()
  await settle()
  const t5 = Date.now()
  const row = page4.getByRole('button', { name: /第一次/ })
  await row.click()
  await expect(page4.getByText('run one')).toBeVisible()
  await row.click()
  await row.click()
  await page4.waitForTimeout(800)
  expect(since(t5).map(r => r.path), 'opening a run row').toEqual(['/runs/R-1/log'])
  // A change notification afterwards does not refetch the cached log.
  const t6 = Date.now()
  await page4.evaluate(() => window.__emit(['tasks']))
  await settle()
  expect(since(t6).map(r => r.path)).not.toContain('/runs/R-1/log')

  // C4: a failing endpoint is retried with growing, jittered gaps — never at once.
  failing.set('/tasks/T-74/runs', true)
  const t7 = Date.now()
  await page4.evaluate(() => window.__emit(['tasks']))
  await page4.waitForTimeout(9_000)
  const tries = since(t7).filter(r => r.path === '/tasks/T-74/runs').map(r => r.at)
  const gaps = tries.slice(1).map((t, i) => t - tries[i] - 250)
  console.log('retry gaps (ms, minus 250ms response delay)', gaps)
  expect(tries.length).toBeGreaterThanOrEqual(3)
  expect(gaps[0]).toBeGreaterThanOrEqual(700)
  expect(gaps[1]).toBeGreaterThanOrEqual(1500)
  if (gaps[2] !== undefined) expect(gaps[2]).toBeGreaterThanOrEqual(3000)
  failing.clear()
  await page4.close()

  // C1: across the whole run no endpoint had two requests in flight at once.
  const overlapping = [...maxActive].filter(([, n]) => n > 1)
  console.log('max concurrent per path', Object.fromEntries(maxActive))
  expect(overlapping).toEqual([])
  expect(errors).toEqual([])
  console.log('T-90 OK')
} finally {
  await browser.close()
}
