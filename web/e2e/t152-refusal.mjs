// vite build && node e2e/t152-refusal.mjs ../artifacts/T-152
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'
import * as seed from '../src/mock/data.ts'

// The open menu can outlive its task snapshot. Exercise the HTTP error path (A-09).
const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [] })
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 900 }, serviceWorkers: 'block' })
  const task = { ...seed.tasks.find(t => t.id === 'T-16'), canSkip: true }
  const reason = '任务已暂停，请先恢复运行'
  let legacy = false
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/v1/')) return route.fulfill({ path: join(process.env.DIST || 'dist', path === '/' ? 'index.html' : path) })
    const key = path.slice(8)
    if (key === 'tasks/T-16/actions/skip') {
      const error = legacy ? { code: 'STATE', message: 'T-16 is parked; skip is not possible now' } : { code: 'SKIP', message: reason }
      return route.fulfill({ status: 409, json: { error } })
    }
    if (key === 'events') return route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
    const data = {
      me: { user: '小林' }, projects: seed.projects, 'projects/cc': seed.projects.find(p => p.id === 'cc'),
      'projects/cc/tasks': [task], 'tasks/T-16': task, 'projects/cc/bots': seed.bots, spaces: seed.spaces,
      'tasks/T-16/verification': { checks: [], screenshots: [] },
    }
    return route.fulfill({ json: data[key] ?? [] })
  })
  for (legacy of [false, true]) {
    await page.goto('http://cadora.test/#/p/cc/task/T-16')
    await page.getByRole('button', { name: '更多操作' }).evaluate(el => el.click())
    await page.getByText('跳过此步', { exact: true }).evaluate(el => el.click())
    await expect(page.locator('[data-sonner-toast]')).toContainText(legacy ? '请刷新后查看当前步骤' : reason)
    await expect(page.locator('body')).not.toContainText('is parked')
    if (!legacy && process.argv[2]) {
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(process.argv[2], 'refusal-375.png') })
    }
    await page.goto('about:blank')
  }
} finally {
  await browser.close()
}
