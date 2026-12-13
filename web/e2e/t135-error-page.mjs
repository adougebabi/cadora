// T-135 browser acceptance (C1-C4) at 375px and 1440px, light and dark.
// Build with the real API client first (`pnpm build`), then from web/:
//   node e2e/t135-error-page.mjs ../artifacts/T-135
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
    crash: true,
  }

  await context.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (state.offline) {
      await route.abort('internetdisconnected')
      return
    }
    if (state.crash && /\/assets\/settings-[\w-]+\.js$/.test(pathname)) {
      if (state.crash === 'chunk') return route.abort('failed')
      await route.fulfill({ contentType: 'text/javascript', body: crashModule })
      return
    }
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


// A loaded module can still throw during render.
const crashModule = `export default function Settings() { if (window.retryOK) return "重试成功"; const rows = undefined; return rows.map(String) }`

const launch = () => chromium.launch({
  args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [],
})

const shot = async (page, name) => {
  if (!out) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(out, `${name}.png`) })
}

let browser = await launch()
try {
  {
    const { context, page, state } = await setupPage(browser, { width: 768, theme: 'light' })
    state.crash = 'chunk'
    await page.goto(origin + '/#/settings')
    const card = page.getByTestId('content-error')
    await expect(card.getByRole('heading')).toHaveText('页面已更新，刷新一下就好', { timeout: 15000 })
    await expect(card.getByRole('button', { name: '刷新' })).toBeVisible()
    await context.close()
  }
  for (const width of [375, 1440]) {
    for (const theme of ['light', 'dark']) {
      if (process.env.CADORA_SINGLE_PROCESS) {
        await browser.close()
        browser = await launch()
      }
      const { context, page, state } = await setupPage(browser, { width, theme })
      try {
        page.on('console', () => {})
        await page.goto(`${origin}/#/settings`)
        const card = page.getByTestId('content-error')

        // C1 — Chinese copy and the primary retry button (C-22, A-08, U-39)
        await expect(card).toBeVisible()
        await expect(card.getByRole('heading')).toHaveText('这页出错了')
        await expect(card).not.toContainText('页面已更新')
        const retry = card.getByRole('button', { name: '重试', exact: true })
        await expect(retry).toBeVisible()
        expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44)
        await expect(page.getByText('Something went wrong')).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await shot(page, `error-${theme}-${width}`)

        // C2 — technical details collapsed by default, expand to show message + copy
        const detail = card.getByTestId('content-error-detail')
        await expect(detail).toBeHidden()
        await card.getByText('技术细节').evaluate(el => el.click())
        await expect(detail).toBeVisible()
        await expect(detail).toContainText("Cannot read properties of undefined (reading 'map')")
        await expect(detail).toContainText('组件栈')
        await page.evaluate(() => {
          window.__copied = ''
          const original = document.execCommand.bind(document)
          document.execCommand = (cmd, ...rest) => {
            if (cmd === 'copy') { window.__copied = document.activeElement?.value ?? ''; return true }
            return original(cmd, ...rest)
          }
        })
        await card.getByRole('button', { name: '复制错误信息' }).evaluate(el => el.click())
        await expect(card.getByRole('button', { name: '已复制' })).toBeVisible()
        const copied = await page.evaluate(() => window.__copied)
        expect(copied).toContain("TypeError: Cannot read properties of undefined (reading 'map')")
        expect(copied).toContain('组件栈')
        await shot(page, `error-details-${theme}-${width}`)

        if (theme === 'light') {
          await page.evaluate(() => { window.retryOK = true })
          await retry.evaluate(el => el.click())
          await expect(page.getByText('重试成功')).toBeVisible()
          await page.reload()
          await expect(card).toBeVisible()
        }

        // C3 — navigation stays: sidebar on desktop, drawer on phone; only content is replaced
        await expect(page.locator('header h1')).toHaveText('设置')
        if (width === 1440) {
          const sidebar = page.locator('aside[aria-label="项目导航"]')
          await expect(sidebar).toBeVisible()
          const cardBox = await card.boundingBox()
          const sideBox = await sidebar.boundingBox()
          expect(cardBox.x).toBeGreaterThan(sideBox.x + sideBox.width)
          await sidebar.getByRole('link', { name: /公共收件箱/ }).first().evaluate(el => el.click())
        } else {
          await page.getByRole('button', { name: '项目导航', exact: true }).evaluate(el => el.click())
          const nav = page.getByRole('dialog', { name: '项目导航' })
          await expect(nav).toBeVisible()
          await nav.getByRole('link', { name: /公共收件箱/ }).evaluate(el => el.click())
        }
        await expect(card).toHaveCount(0)
        await expect(page.locator('#root')).not.toContainText('页面已更新')

        // C4 — API failures use the T-91 light notice, never the error page
        state.crash = false
        state.failConversations = true
        state.failOverview = true
        await page.goto(`${origin}/#/p/${pid}/group?tab=board`)
        await page.reload()
        await expect(page.getByTestId('degraded-notice')).toBeVisible({ timeout: 15000 })
        await expect(card).toHaveCount(0)
        await shot(page, `api-fail-${theme}-${width}`)

        // C4 — offline: lazy route waits and shows the reconnect toast, not the error page
        state.failConversations = false
        state.failOverview = false
        state.offline = true
        await context.setOffline(true)
        await page.evaluate(() => { location.hash = '#/spaces' })
        await expect(page.getByText('连接中断，正在重连…')).toBeVisible({ timeout: 15000 })
        await expect(card).toHaveCount(0)
        await expect(page.getByTestId('degraded-notice').or(page.getByText('连接中断，正在重连…')).first()).toBeVisible()
        await shot(page, `offline-${theme}-${width}`)
        state.offline = false
        await context.setOffline(false)
        await expect(page.getByTestId('content-error')).toHaveCount(0)
        console.log(`ok ${theme} ${width}`)
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}
