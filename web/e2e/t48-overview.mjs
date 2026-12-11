// Build with the real API client, then run node e2e/t48-overview.mjs ../docs/screenshots/t-48.
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const origin = 'http://cadora.test'
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url), 'utf8'))
const out = process.argv[2] && resolve(process.argv[2])
if (out) await mkdir(out, { recursive: true })
const pid = 'cc'
const tasks = seed.tasks.filter((task) => task.projectId === pid)
const projectPath = `/api/v1/projects/${pid}`
const overviewPath = `${projectPath}/overview`
const overview = {
  segments: {
    tasks: { data: tasks },
    spaces: { data: seed.spaces },
    spend: { data: { day: '', cost: 0.94, runs: 6, minutes: 58, pmTokens: 42000, budget: 20 } },
    inbox: { data: [] },
  },
}
const responses = {
  '/api/v1/me': { user: 'demo', csrf: '' },
  [projectPath]: seed.projects.find((entry) => entry.id === pid),
  [`${projectPath}/bots`]: seed.bots.filter((bot) => bot.projectId === pid),
}
async function check(width) {
  const browser = await chromium.launch({
    args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : [],
  })
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    isMobile: width === 375,
    hasTouch: width === 375,
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  const paths = []
  const requests = []
  const pageErrors = []
  let mode = 'success'
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.addInitScript(() => {
    let hidden = false
    Object.defineProperties(document, {
      hidden: { get: () => hidden },
      visibilityState: { get: () => hidden ? 'hidden' : 'visible' },
    })
    window.setTestVisibility = (value) => {
      hidden = value
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
  await context.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (!pathname.startsWith('/api/')) {
      await route.fulfill({ path: resolve(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
      return
    }
    paths.push(pathname)
    if (pathname === overviewPath) {
      requests.push(Date.now())
      if (mode === 'timeout') return
      if (mode === 'failure') {
        await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        return
      }
      const payload = mode === 'partial'
        ? { segments: { ...overview.segments, tasks: { data: null, error: { code: 'UNAVAILABLE' } } } }
        : overview
      await route.fulfill({ json: payload })
      return
    }
    if (pathname === '/api/v1/events') {
      await route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
      return
    }
    await route.fulfill(pathname in responses ? { json: responses[pathname] } : { status: 404 })
  })

  try {
    const board = page.getByTestId('kanban-board')
    const notice = page.getByText('控制面暂时连不上，数据已保留', { exact: true })
    const card = board.locator('li[data-task-id="T-21"]')
    const setHidden = (hidden) => page.evaluate((value) => window.setTestVisibility(value), hidden)
    const requestCount = (count, timeout) => expect.poll(() => requests.length, { timeout }).toBe(count)
    await page.goto(`${origin}/#/p/${pid}/group?tab=board`)
    await expect(card).toBeVisible()

    // C1 / C4: one initial summary, followed by polling at intervals of at least two seconds.
    expect(requests).toHaveLength(1)
    await requestCount(2, 5_000)
    expect(requests[1] - requests[0]).toBeGreaterThanOrEqual(2_000)

    // C2: wait longer than the normal interval while hidden, then refresh within one second.
    await setHidden(true)
    await page.waitForTimeout(3_250)
    expect(requests).toHaveLength(2)
    mode = 'failure'
    await setHidden(false)
    await requestCount(3, 1_000)

    // C3 / C5: the notice preserves the board on server errors and partial failures.
    await expect(notice).toBeVisible()
    await expect(card).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    if (out) await page.screenshot({ path: resolve(out, `overview-${width}.png`) })
    mode = 'partial'
    await requestCount(4, 8_000)
    expect(requests[3] - requests[2]).toBeGreaterThanOrEqual(5_900)
    await expect(notice).toBeVisible()
    await expect(card).toBeVisible()

    // The next retry times out after eight seconds. Resuming immediately retries the retained view.
    mode = 'timeout'
    await requestCount(5, 14_000)
    expect(requests[4] - requests[3]).toBeGreaterThanOrEqual(11_900)
    await page.waitForEvent('requestfailed', {
      predicate: (request) => new URL(request.url()).pathname === overviewPath,
      timeout: 10_000,
    })
    await expect(notice).toBeVisible()
    await expect(card).toBeVisible()
    await setHidden(true)
    mode = 'success'
    await setHidden(false)
    await requestCount(6, 1_000)
    await expect(notice).toBeHidden()
    await expect(card).toBeVisible()

    // A cold first-load failure still renders the page shell and a retryable board error.
    mode = 'failure'
    await page.reload()
    await expect(notice).toBeVisible()
    await expect(page.getByRole('button', { name: '重试', exact: true }).first()).toBeVisible()
    expect(paths.filter((path) => /\/(tasks|spend|spaces|inbox)$/.test(path))).toEqual([])
    expect(pageErrors).toEqual([])
    console.log(`${width}px passed C1–C5 (C-05, C-06, C-08, U-34, A-09)`)
  } finally {
    await browser.close()
  }
}

await Promise.all([check(375), check(768)])
