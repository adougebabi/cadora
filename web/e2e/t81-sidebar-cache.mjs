// Build with the real API client, then run:
//   node e2e/t81-sidebar-cache.mjs ../artifacts/T-81
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = process.argv[2] && resolve(process.argv[2])
if (out) await mkdir(out, { recursive: true })

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url), 'utf8'))
const origin = 'http://cadora.test'
const CACHE_KEY = 'cadora.sidebar.cache'
const SLOW_MS = 4_000

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function initialFixtures() {
  const project = { ...seed.projects[0], id: 'cc', name: 'Cadora' }
  const bots = seed.bots
    .filter((b) => b.projectId === 'cc')
    .map((b) => ({
      ...b,
      deleted: false,
      status: b.role === 'dev' ? 'working' : 'idle',
    }))
  const tasks = [74, 72].map((n, i) => ({
    id: `T-${n}`,
    projectId: 'cc',
    kind: 'dev',
    title: i === 0 ? '项目配置同步' : '任务详情页',
    state: 'developing',
    botId: bots.find((b) => b.role === 'dev')?.id,
    flags: [],
    criteria: [],
    deps: [],
    updatedAt: Date.now(),
    reworkCount: 0,
  }))
  const conversations = [
    { id: 'inbox', kind: 'inbox', title: '收件箱', preview: '2 项待处理', at: Date.now() - 60_000, unread: 0, pending: 2 },
    { id: 'pm:cc', kind: 'pm', projectId: 'cc', title: 'PM', preview: '上次同步的 PM 摘要', at: Date.now() - 30_000, unread: 0, pending: 0 },
    { id: 'group:cc', kind: 'group', projectId: 'cc', title: 'Cadora', preview: '正在推进开发中', at: Date.now() - 10_000, unread: 3, pending: 0 },
  ]
  return { project, bots, tasks, conversations }
}

function updatedFixtures() {
  const base = initialFixtures()
  const bots = base.bots.map((b, idx) => ({
    ...b,
    status: idx === 1 ? 'stuck' : idx === 2 ? 'offline' : 'idle',
  }))
  const tasks = [74, 72, 71, 70].map((n, i) => ({
    id: `T-${n}`,
    projectId: 'cc',
    kind: 'dev',
    title: `实时任务 ${i + 1}`,
    state: 'developing',
    botId: bots[1]?.id,
    flags: [],
    criteria: [],
    deps: [],
    updatedAt: Date.now(),
    reworkCount: 0,
  }))
  const conversations = [
    { id: 'inbox', kind: 'inbox', title: '收件箱', preview: '5 项待处理', at: Date.now(), unread: 0, pending: 5 },
    { id: 'pm:cc', kind: 'pm', projectId: 'cc', title: 'PM', preview: '接口返回的最新 PM 摘要', at: Date.now(), unread: 0, pending: 0 },
    { id: 'group:cc', kind: 'group', projectId: 'cc', title: 'Cadora', preview: '接口最新状态', at: Date.now(), unread: 0, pending: 0 },
  ]
  return { project: base.project, bots, tasks, conversations }
}

async function runWidth(width) {
  const browser = await chromium.launch({
    args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [],
  })
  try {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      isMobile: width === 375,
      hasTouch: width === 375,
      serviceWorkers: 'block',
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))

    let state = initialFixtures()
    let appVersion = 'v1.0.0'
    let apiDelayMs = SLOW_MS
    let gate = null

    const waitGate = async () => {
      if (gate) await gate
      else if (apiDelayMs > 0) await sleep(apiDelayMs)
    }

    await context.route(`${origin}/**`, async (route) => {
      const { pathname } = new URL(route.request().url())
      if (!pathname.startsWith('/api/v1/')) {
        await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
        return
      }
      const path = pathname.slice('/api/v1'.length)
      if (path === '/events') {
        await route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
        return
      }
      if (path === '/me') {
        await route.fulfill({ json: { user: 'demo', csrf: '', version: appVersion } })
        return
      }
      if (path === '/conversations') {
        await waitGate()
        await route.fulfill({ json: state.conversations })
        return
      }
      if (path === '/bots') {
        await waitGate()
        await route.fulfill({ json: state.bots })
        return
      }
      if (path === '/projects') {
        await route.fulfill({ json: [state.project] })
        return
      }
      if (path === '/projects/cc') {
        await route.fulfill({ json: state.project })
        return
      }
      if (path === '/projects/cc/bots') {
        await route.fulfill({ json: state.bots })
        return
      }
      if (path === '/projects/cc/tasks') {
        await waitGate()
        await route.fulfill({ json: state.tasks })
        return
      }
      if (path === '/projects/cc/overview') {
        await waitGate()
        await route.fulfill({
          json: {
            segments: {
              tasks: { data: state.tasks },
              spaces: { data: seed.spaces },
              inbox: { data: [] },
              spend: { data: { day: '', cost: 0.5, runs: 2, minutes: 10, pmTokens: 1000, budget: 20 } },
            },
          },
        })
        return
      }
      await route.fulfill({ json: [] })
    })

    const targetUrl = width >= 1024 ? `${origin}/#/p/cc/group?tab=board` : `${origin}/#/`
    const sidebar = page.locator('aside[aria-label="项目导航"]')
    const sidebarHost = width >= 1024 ? page.locator('div.h-dvh').first().locator('> :first-child') : page.locator('main')
    const skeleton = sidebarHost.locator('[aria-busy] [data-slot="skeleton"]')
    const capture = async (name) => {
      await page.evaluate(() => document.fonts.ready)
      if (out) await page.screenshot({ path: join(out, `${name}-${width}.png`) })
    }

    // ---------- C2: Cold load without cache shows skeleton during 4s API delay ----------
    const coldStart = Date.now()
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' })
    await expect(skeleton.first()).toBeVisible({ timeout: 2_000 })
    await expect(sidebar).toHaveCount(0)
    if (width === 1440) await capture('cold-skeleton')
    await expect(sidebar).toBeVisible({ timeout: 8_000 })
    const coldMs = Date.now() - coldStart
    const coldPerfMs = await page.evaluate(() => Math.round(performance.now()))
    expect(coldMs).toBeGreaterThanOrEqual(SLOW_MS - 200)

    // Verify real API data is rendered and persisted to localStorage
    await expect(sidebar).toContainText('2 项待处理')
    await expect(sidebar).toContainText('上次同步的 PM 摘要')
    await expect(sidebar).toContainText('2 运行中')
    await expect(sidebar.locator('[aria-label="3 条未读"]')).toBeVisible()
    const totalBots = state.bots.length
    await expect(sidebar).toContainText(`Swarm · ${totalBots} 正常 / 0 异常`)

    const cachedRaw = await page.evaluate((k) => localStorage.getItem(k), CACHE_KEY)
    expect(cachedRaw).toBeTruthy()
    const cachedObj = JSON.parse(cachedRaw)
    expect(cachedObj.version).toBe(1)
    expect(cachedObj.conversations).toHaveLength(3)
    expect(cachedObj.bots).toHaveLength(totalBots)
    expect(cachedObj.runningCounts.cc).toBe(2)

    await capture('before-refresh')

    // ---------- C1 + C3: Reload with cache renders immediately while 4s API is still pending, then silently replaces with fresh server data ----------
    state = updatedFixtures()
    let releaseGate
    gate = new Promise((r) => {
      releaseGate = r
    })

    const warmStart = Date.now()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(sidebar).toBeVisible({ timeout: SLOW_MS - 1_000 })
    const warmMs = Date.now() - warmStart
    const warmPerfMs = await page.evaluate(() => Math.round(performance.now()))
    expect(warmMs).toBeLessThan(SLOW_MS - 1_000)

    // Still showing cached data with zero sidebar skeleton while API is blocked
    await expect(skeleton).toHaveCount(0)
    await expect(sidebar).toContainText('2 项待处理')
    await expect(sidebar).toContainText('上次同步的 PM 摘要')
    await expect(sidebar).toContainText('2 运行中')
    await expect(sidebar.locator('[aria-label="3 条未读"]')).toBeVisible()
    await expect(sidebar).toContainText(`Swarm · ${totalBots} 正常 / 0 异常`)

    await capture('after-refresh')

    // Release fresh API response -> C3 silently replaces cached UI with fresh server data
    releaseGate()
    gate = null
    apiDelayMs = 0

    await expect(sidebar).toContainText('5 项待处理', { timeout: 3_000 })
    await expect(sidebar).toContainText('接口返回的最新 PM 摘要')
    await expect(sidebar).toContainText('4 运行中')
    await expect(sidebar).toContainText('1 阻塞')
    await expect(sidebar).toContainText(`Swarm · ${totalBots - 2} 正常 / 2 异常`)
    await expect(sidebar.locator('[aria-label="3 条未读"]')).toHaveCount(0)

    await capture('after-sync')

    // Verify localStorage updated to fresh API data
    const refreshedObj = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), CACHE_KEY))
    expect(refreshedObj.conversations.find((c) => c.id === 'inbox').pending).toBe(5)
    expect(refreshedObj.conversations.find((c) => c.id === 'group:cc').unread).toBe(0)
    expect(refreshedObj.runningCounts.cc).toBe(4)

    // ---------- Version mismatch falls back to skeleton ----------
    await page.evaluate((k) => {
      const obj = JSON.parse(localStorage.getItem(k))
      obj.version = 999
      localStorage.setItem(k, JSON.stringify(obj))
    }, CACHE_KEY)
    let releaseVersionGate
    gate = new Promise((r) => {
      releaseVersionGate = r
    })
    await page.reload()
    await expect(skeleton.first()).toBeVisible({ timeout: 2_000 })
    await expect(sidebar).toHaveCount(0)
    releaseVersionGate()
    gate = null
    await expect(sidebar).toBeVisible({ timeout: 3_000 })
    const repairedObj = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), CACHE_KEY))
    expect(repairedObj.version).toBe(1)

    // ---------- App version mismatch also falls back to skeleton ----------
    appVersion = 'v2.0.0'
    let releaseAppVersionGate
    gate = new Promise((r) => {
      releaseAppVersionGate = r
    })
    await page.reload()
    await expect(skeleton.first()).toBeVisible({ timeout: 2_000 })
    await expect(sidebar).toHaveCount(0)
    releaseAppVersionGate()
    gate = null
    await expect(sidebar).toBeVisible({ timeout: 3_000 })

    // No horizontal overflow and zero page errors
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])

    return { width, coldMs, coldPerfMs, warmMs, warmPerfMs }
  } finally {
    await browser.close()
  }
}

const results = []
for (const width of [375, 768, 1440]) {
  results.push(await runWidth(width))
}
for (const r of results) {
  console.log(`${r.width}px passed C1-C3 + version mismatch: cold=${r.coldPerfMs}ms (wall ${r.coldMs}ms), warm=${r.warmPerfMs}ms (wall ${r.warmMs}ms)`)
}
