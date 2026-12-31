// cadora: T-722 C1 C2
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { build } from 'vite'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const projectId = 'cadora'
const projectPath = `/api/v1/projects/${projectId}`
const collection = projectPath + '/automations'
const pageUrl = `${base}/#/p/${projectId}/automations`
const csrf = 'automation-regression-session'
const daily = {
  id: 'daily-report',
  name: '每日进度汇报',
  scheduleText: '每天 18:25',
  lastRunAt: Date.parse('2026-06-01T10:25:00Z'),
  nextRunAt: Date.parse('2026-06-02T10:25:00Z'),
  enabled: true,
  toggleable: true,
}
const reenabledAt = Date.parse('2026-06-03T10:25:00Z')
const weekly = {
  id: 'weekly-retro',
  name: '每周复盘',
  scheduleText: '每周一次 · 复盘时段内',
  lastRunAt: null,
  nextRunAt: Date.parse('2026-06-08T01:00:00Z'),
  enabled: true,
  toggleable: true,
}
const patrol = {
  id: 'sys:pm_patrol',
  name: 'PM 巡检',
  scheduleText: '每 5 分钟',
  lastRunAt: Date.parse('2026-06-01T02:00:00Z'),
  nextRunAt: Date.parse('2026-06-01T02:05:00Z'),
  enabled: true,
  toggleable: false,
}
const widths = [390, 768, 1280]

let dist
let browser
before(async () => {
  // The acceptance preview uses an in-memory API. Exercise the HTTP client with a production build and intercepted responses.
  process.env.VITE_DATA = 'http'
  dist = await mkdtemp(join(tmpdir(), 't722-automations-'))
  await build({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    build: { outDir: dist, emptyOutDir: true },
    logLevel: 'error',
  })
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  if (dist) await rm(dist, { recursive: true, force: true })
})

async function withAutomations(width, check) {
  const page = await browser.newPage({
    viewport: { width, height: 844 },
    hasTouch: width <= 768,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  let report = { ...daily }
  let patchGate = Promise.resolve()
  const methods = []
  const project = { id: projectId, name: 'Cadora', settings: {} }
  try {
    await page.route(`${base}/**`, async route => {
      const request = route.request()
      const { pathname } = new URL(request.url())
      if (pathname === '/api/v1/me') return route.fulfill({ json: { user: 't722', csrf } })
      if (pathname === '/api/v1/projects') return route.fulfill({ json: [project] })
      if (pathname === projectPath) return route.fulfill({ json: project })
      if (pathname === projectPath + '/knowledge') return route.fulfill({ json: null })
      if (pathname === '/api/v1/events') {
        return route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
      }
      if (pathname === collection) {
        methods.push(request.method())
        return route.fulfill({ json: { items: [report, weekly, patrol, { id: 'missing-fields' }] } })
      }
      if (pathname === `${collection}/${daily.id}` && request.method() === 'PATCH') {
        const { enabled } = request.postDataJSON()
        await patchGate
        report = { ...report, enabled, nextRunAt: enabled ? reenabledAt : null }
        return route.fulfill({ json: report })
      }
      if (pathname.startsWith('/api/v1/')) return route.fulfill({ json: [] })
      const file = pathname === '/' ? 'index.html' : pathname.slice(1)
      return route.fulfill({ path: join(dist, file) })
    })
    await page.goto(pageUrl)
    const list = page.getByRole('region', { name: '项目自动化' }).or(page.locator('[data-automations]')).first()
    await expect(list.locator('[data-automation]').first()).toBeVisible()
    await check({
      page,
      methods,
      rows: list.locator('[data-automation]'),
      runs: list.locator('[data-run-list] > li'),
      holdPatch: () => {
        const { promise, resolve } = Promise.withResolvers()
        patchGate = promise
        return resolve
      },
    })
  } finally {
    await page.close()
  }
}

const exactText = (row, text) => row.getByText(text, { exact: true })
const forName = (rows, name) => rows.filter({ has: exactText(rows.page(), name) })
const time = (row, at) => row.locator(`time[datetime="${new Date(at).toISOString()}"]`)

test('C1: renders the project GET response and shows unknown values in every missing field', async () => {
  for (const width of widths) {
    await withAutomations(width, async ({ methods, rows, runs }) => {
      expect(new Set(methods), `${width}px: requests the project automation list with GET`).toEqual(new Set(['GET']))
      await expect(rows).toHaveCount(4)
      for (const item of [daily, weekly]) {
        const row = forName(rows, item.name)
        await expect(exactText(row, item.name)).toBeVisible()
        await expect(exactText(row, item.scheduleText)).toBeVisible()
        await expect(row.getByRole('switch', { name: `${item.name}启停` })).toBeChecked()
        await expect(time(row, item.nextRunAt)).toBeVisible()
      }
      const system = forName(rows, patrol.name)
      await expect(exactText(system, patrol.scheduleText)).toBeVisible()
      await expect(exactText(system, '不可停用')).toBeVisible()
      await expect(system.getByRole('switch')).toHaveCount(0)

      // 最近运行 lists only automations that have run.
      await expect(runs).toHaveCount(2)
      for (const item of [daily, patrol]) await expect(time(forName(runs, item.name), item.lastRunAt)).toBeVisible()

      const missing = rows.filter({ has: rows.page().getByRole('heading', { name: '未知', exact: true }) })
      await expect(missing).toHaveCount(1)
      await expect(exactText(missing, '周期未知')).toBeVisible()
      await expect(exactText(missing, '状态未知')).toBeVisible()
      await expect(missing.getByText(/^下次运行\s*未知$/)).toBeVisible()
      await expect(missing.getByRole('switch')).toHaveCount(0)
      await expect(missing.locator('time')).toHaveCount(0)
    })
  }
})

test('C2: PATCHes the selected row and renders the confirmed status and next run', async () => {
  for (const width of widths) {
    await withAutomations(width, async ({ page, rows, runs, holdPatch }) => {
      const row = forName(rows, daily.name)
      const control = row.getByRole('switch', { name: `${daily.name}启停` })
      const patchUrl = `${base}${collection}/${daily.id}`
      await expect(control).toHaveAttribute('aria-checked', 'true')
      await expect(time(row, daily.nextRunAt)).toHaveText('6/2 18:25')

      for (const enabled of [false, true]) {
        const release = holdPatch()
        try {
          const [request] = await Promise.all([
            page.waitForRequest(request => request.url() === patchUrl && request.method() === 'PATCH'),
            control.click(),
          ])
          expect(request.postDataJSON()).toEqual({ enabled })
          expect(request.headers()['x-csrf-token']).toBe(csrf)
          await expect(control).toBeDisabled()
          await expect(control).toHaveAttribute('aria-checked', String(!enabled))
        } finally {
          release()
        }
        await expect(control).toBeEnabled()
        await expect(control).toHaveAttribute('aria-checked', String(enabled))
        if (enabled) await expect(time(row, reenabledAt)).toHaveText('6/3 18:25')
        else {
          await expect(exactText(row, '已停用')).toBeVisible()
          await expect(row.locator('time')).toHaveCount(0)
        }
        await expect(time(forName(runs, daily.name), daily.lastRunAt)).toBeVisible()
        await expect(forName(rows, weekly.name).getByRole('switch')).toBeChecked()
      }
    })
  }
})
