// T-91 browser acceptance tests (C1-C4) across 375px, 768px, and 1440px (light & dark).
// Build web with real API client first (`pnpm build`), then run from web/:
//   node e2e/t91-degraded.mjs ../artifacts/T-91
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = process.argv[2] && resolve(process.argv[2])
if (out) await mkdir(out, { recursive: true })

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url), 'utf8'))
const origin = 'http://cadora.test'
const pid = 'cc'

const project = { ...seed.projects[0], id: pid, name: 'Cadora' }
const bots = seed.bots
  .filter((b) => b.projectId === pid)
  .map((b) => ({ ...b, deleted: false, status: b.role === 'dev' ? 'working' : 'idle' }))
const tasks = [
  {
    id: 'T-74',
    projectId: pid,
    kind: 'dev',
    title: '项目配置同步',
    state: 'developing',
    botId: bots.find((b) => b.role === 'dev')?.id,
    flags: [],
    criteria: [],
    deps: [],
    updatedAt: Date.now(),
    reworkCount: 0,
  },
  {
    id: 'T-75',
    projectId: pid,
    kind: 'dev',
    title: '侧栏错误降级验证',
    state: 'ready',
    botId: bots.find((b) => b.role === 'dev')?.id,
    flags: [],
    criteria: [],
    deps: [],
    updatedAt: Date.now(),
    reworkCount: 0,
  },
]
const conversations = [
  { id: 'inbox', kind: 'inbox', title: '收件箱', preview: '2 项待处理', at: Date.now() - 60_000, unread: 0, pending: 2 },
  { id: 'pm:cc', kind: 'pm', projectId: pid, title: 'PM', preview: '上次同步的 PM 摘要', at: Date.now() - 30_000, unread: 0, pending: 0 },
  { id: 'group:cc', kind: 'group', projectId: pid, title: 'Cadora', preview: '正在推进开发中', at: Date.now() - 10_000, unread: 2, pending: 0 },
]
const overview = {
  segments: {
    tasks: { data: tasks },
    spaces: { data: seed.spaces },
    spend: { data: { day: '', cost: 0.94, runs: 6, minutes: 58, pmTokens: 42000, budget: 20 } },
    inbox: { data: [] },
  },
}

async function setupPage(browser, { width, theme }) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    isMobile: width === 375,
    hasTouch: width === 375,
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(e.message))

  await page.addInitScript((t) => {
    localStorage.setItem('theme', t)
    const instances = []
    class MockEventSource extends EventTarget {
      static CONNECTING = 0
      static OPEN = 1
      static CLOSED = 2
      constructor(url) {
        super()
        this.url = url
        this.readyState = 0
        instances.push(this)
        if (!window.__sseDown) {
          setTimeout(() => {
            if (this.readyState !== 2 && !window.__sseDown) {
              this.readyState = 1
              this.dispatchEvent(new Event('open'))
            }
          }, 10)
        } else {
          setTimeout(() => {
            if (this.readyState !== 2) {
              this.readyState = 2
              this.dispatchEvent(new Event('error'))
            }
          }, 10)
        }
      }
      close() {
        this.readyState = 2
      }
    }
    window.__sseDown = false
    window.__setSseDown = (down) => {
      window.__sseDown = down
      const current = instances[instances.length - 1]
      if (!current) return
      if (down) {
        current.readyState = 2
        current.dispatchEvent(new Event('error'))
      } else {
        current.readyState = 1
        current.dispatchEvent(new Event('open'))
      }
    }
    window.__emitSseChange = (topics) => {
      const current = instances[instances.length - 1]
      if (!current) return
      current.dispatchEvent(new MessageEvent('change', { data: JSON.stringify(topics) }))
    }
    window.EventSource = MockEventSource
  }, theme)

  const state = {
    failConversations: false,
    failBots: false,
    failOverview: false,
    convRequests: [],
    convGate: null,
  }

  await context.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (!pathname.startsWith('/api/v1/')) {
      await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
      return
    }
    const path = pathname.slice('/api/v1'.length)
    if (path === '/me') {
      await route.fulfill({ json: { user: 'demo', csrf: '', version: 'v1.0.0' } })
      return
    }
    if (path === '/conversations') {
      state.convRequests.push(Date.now())
      if (state.convGate) await state.convGate
      if (state.failConversations) {
        await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'timeout' } } })
        return
      }
      await route.fulfill({ json: conversations })
      return
    }
    if (path === '/bots') {
      if (state.failBots) {
        await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        return
      }
      await route.fulfill({ json: bots })
      return
    }
    if (path === '/projects') {
      await route.fulfill({ json: [project] })
      return
    }
    if (path === `/projects/${pid}`) {
      await route.fulfill({ json: project })
      return
    }
    if (path === `/projects/${pid}/bots`) {
      await route.fulfill({ json: bots })
      return
    }
    if (path === `/projects/${pid}/overview`) {
      if (state.failOverview) {
        await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
        return
      }
      await route.fulfill({ json: overview })
      return
    }
    await route.fulfill({ json: [] })
  })

  return { context, page, state, pageErrors }
}

const browser = await chromium.launch({
  args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [],
})

try {
  // 1. Desktop (1440px, light & dark): full C1, C2, C3, C4 verification
  for (const theme of ['light', 'dark']) {
    const { context, page, state, pageErrors } = await setupPage(browser, { width: 1440, theme })
    try {
      await page.goto(`${origin}/#/p/${pid}/group?tab=board`)
      const sidebar = page.locator('aside[aria-label="项目导航"]')
      const board = page.getByTestId('kanban-board')
      const notice = page.getByTestId('degraded-notice')
      const card = board.locator('li[data-task-id="T-74"]')

      await expect(sidebar).toBeVisible()
      await expect(sidebar).toContainText('Cadora')
      await expect(card).toBeVisible()
      await expect(notice).toHaveCount(0)

      // Mark DOM identity and type in sidebar search to prove zero unmount / whole-page re-render (C3)
      await page.evaluate(() => {
        const aside = document.querySelector('aside[aria-label="项目导航"]')
        const kanban = document.querySelector('[data-testid="kanban-board"]')
        window.__asideNode = aside
        window.__boardNode = kanban
      })

      // C1 + C3: Fail multiple APIs simultaneously (conversations + bots + overview)
      state.failConversations = true
      state.failBots = true
      state.failOverview = true
      // Trigger mid-session refetch of conversations & bots via SSE change invalidation
      await page.evaluate(() => window.__emitSseChange(['messages', 'bots']))
      await expect.poll(() => state.convRequests.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2)

      // Single light notice appears; sidebar and board remain fully intact and non-obstructed
      await expect(notice).toHaveCount(1, { timeout: 6_000 })
      await expect(notice).toContainText('控制面暂时连不上，数据已保留')
      await expect(sidebar).toBeVisible()
      await expect(sidebar).toContainText('Cadora')
      await expect(card).toBeVisible()
      await expect(page.getByText('加载失败')).toHaveCount(0)
      await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)

      // Non-obstructing layout check: notice sits above sidebar & board without overlapping either
      const boxes = await page.evaluate(() => {
        const n = document.querySelector('[data-testid="degraded-notice"]').getBoundingClientRect()
        const s = document.querySelector('aside[aria-label="项目导航"]').getBoundingClientRect()
        const h = document.querySelector('main header').getBoundingClientRect()
        return {
          noticeBottom: n.bottom,
          sidebarTop: s.top,
          headerTop: h.top,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      expect(boxes.noticeBottom).toBeLessThanOrEqual(boxes.sidebarTop + 1)
      expect(boxes.noticeBottom).toBeLessThanOrEqual(boxes.headerTop + 1)
      expect(boxes.overflow).toBeLessThanOrEqual(0)

      if (out) await page.screenshot({ path: join(out, `desktop-${theme}-1440.png`) })

      // Verify exact same DOM nodes survived without remount (C3)
      const sameNodes = await page.evaluate(() => ({
        aside: document.querySelector('aside[aria-label="项目导航"]') === window.__asideNode,
        board: document.querySelector('[data-testid="kanban-board"]') === window.__boardNode,
      }))
      expect(sameNodes).toEqual({ aside: true, board: true })

      if (theme === 'light') {
        // C4: Manual retry respects backoff and does NOT stack requests on rapid clicks
        // Pause overview failure so only conversations drives clean request counting
        state.failOverview = false
        state.failBots = false
        await page.waitForTimeout(200)

        const retryBtn = notice.getByRole('button', { name: /重试/ })
        await expect(retryBtn).toBeEnabled()

        // Hold 1st manual retry in-flight and hammer button rapidly
        let releaseGate
        state.convGate = new Promise((r) => {
          releaseGate = r
        })
        const beforeRetry = state.convRequests.length
        await retryBtn.click()
        await expect(retryBtn).toBeDisabled()
        await retryBtn.evaluate((el) => {
          el.click()
          el.click()
          el.click()
        })
        expect(state.convRequests.length).toBe(beforeRetry + 1)

        // Release -> fails -> 2s backoff cooldown engages
        releaseGate()
        state.convGate = null
        await expect(retryBtn).toContainText(/重试 \(\ds\)/)
        await expect(retryBtn).toBeDisabled()
        const afterFirstManual = state.convRequests.length
        await page.waitForTimeout(800)
        expect(state.convRequests.length).toBe(afterFirstManual)

        // Wait for 2s cooldown to finish, click again -> 2nd manual retry enters 4s backoff
        await expect(retryBtn).toBeEnabled({ timeout: 3_500 })
        await retryBtn.click()
        await expect(retryBtn).toContainText(/重试 \([34]s\)/)
        await expect(retryBtn).toBeDisabled()

        // C3: Collapse stays collapsed even if another failure occurs in the same outage
        await notice.getByRole('button', { name: '收起' }).click()
        await expect(notice).toHaveCount(0)
        await page.evaluate(() => window.__emitSseChange(['messages']))
        await page.waitForTimeout(300)
        await expect(notice).toHaveCount(0)

        // C2: Restore backend -> auto-recovery clears degraded state without clicking Retry
        const beforeRecover = state.convRequests.length
        state.failConversations = false
        await expect.poll(() => state.convRequests.length, { timeout: 14_000 }).toBeGreaterThan(beforeRecover)
        await expect(notice).toHaveCount(0)
        await expect(sidebar).toContainText('Cadora')

        // C2 (SSE): Disconnect event stream -> stream light notice appears, then auto-disappears on reconnect
        await page.evaluate(() => window.__setSseDown(true))
        await expect(notice).toHaveCount(1, { timeout: 6_000 })
        await expect(notice).toContainText('实时连接暂时断开，数据已保留')
        await expect(sidebar).toBeVisible()
        await expect(card).toBeVisible()
        await page.evaluate(() => window.__setSseDown(false))
        await expect(notice).toHaveCount(0, { timeout: 2_000 })
      } else {
        // Dark theme C2 quick auto-recovery check
        state.failConversations = false
        state.failBots = false
        state.failOverview = false
        await expect(notice).toHaveCount(0, { timeout: 10_000 })
      }

      expect(pageErrors).toEqual([])
      console.log(`1440px ${theme} passed C1-C4`)
    } finally {
      await context.close()
    }
  }

  // 2. Mobile & Tablet (375px & 768px): board + mobile sidebar views, zero overflow, screenshots
  for (const width of [375, 768]) {
    for (const theme of ['light', 'dark']) {
      const { context, page, state, pageErrors } = await setupPage(browser, { width, theme })
      try {
        // Board view at 375 / 768
        await page.goto(`${origin}/#/p/${pid}/group?tab=board`)
        const board = page.getByTestId('kanban-board')
        const notice = page.getByTestId('degraded-notice')
        const card = board.locator('li[data-task-id="T-74"]')
        await expect(card).toBeVisible()

        state.failOverview = true
        await expect(notice).toHaveCount(1, { timeout: 6_000 })
        await expect(notice).toContainText('控制面暂时连不上，数据已保留')
        await expect(card).toBeVisible()
        await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        if (out) await page.screenshot({ path: join(out, `board-${theme}-${width}.png`) })

        // Auto-recover without clicking retry (C2)
        state.failOverview = false
        await expect(notice).toHaveCount(0, { timeout: 10_000 })

        // Mobile sidebar view (/) preserves loaded conversations when /conversations fails (C1 + C3)
        await page.goto(`${origin}/#/`)
        const sidebar = page.locator('aside[aria-label="项目导航"]')
        await expect(sidebar).toBeVisible()
        await expect(sidebar).toContainText('Cadora')

        state.failConversations = true
        await page.evaluate(() => window.__emitSseChange(['messages']))
        await expect(notice).toHaveCount(1, { timeout: 5_000 })
        await expect(sidebar).toBeVisible()
        await expect(sidebar).toContainText('Cadora')
        await expect(page.getByText('加载失败')).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        if (out && theme === 'light') await page.screenshot({ path: join(out, `sidebar-${theme}-${width}.png`) })

        state.failConversations = false
        await expect(notice).toHaveCount(0, { timeout: 8_000 })
        expect(pageErrors).toEqual([])
        console.log(`${width}px ${theme} passed C1-C3`)
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}
