// T-165 C3/C5, U-14/U-20, A-02 and C-01 — check both widths and visible text.
// vite build && node e2e/t165-queue.mjs ../artifacts/T-165
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url)))
const origin = 'http://cadora.test'
const project = { ...seed.projects[0], id: 'cadora', name: 'cadora' }
const bots = seed.bots.filter(b => b.projectId === 'cc').map(b => ({ ...b, projectId: 'cadora' }))
const group = { id: 'group:cadora', projectId: 'cadora', kind: 'group', title: 'cadora', unread: 0 }
for (const width of [375, 768, 1440]) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const task = {
      id: 'T-165', projectId: 'cadora', kind: 'dev', title: '排队任务写明位次与预计开始', state: 'ready',
      flags: [], criteria: [], deps: [], updatedAt: Date.now(), reworkCount: 0,
      queuePos: 1, queueRank: 1, priority: 'high', queueReason: '高优先级 · 按创建顺序', waiting: '马上开始',
    }
    const tasks = [
      task,
      { ...task, id: 'T-166', title: '优化移动端拖动手柄', queuePos: 2, queueRank: 2, parentId: 'T-125', queueReason: '高优先级 · T-125 第 2 步', waiting: '等待槽位空出' },
      { ...task, id: 'T-167', title: '接入看板设计', queuePos: 3, queueRank: undefined, queueReason: undefined, queueWait: 'dependency', waiting: '依赖 T-161 还没完成，完成后自动重试' },
      { ...task, id: 'T-168', title: '补充验收用例', queuePos: 4, queueRank: undefined, queueReason: undefined, queueWait: 'quota', waiting: '开发空间 · Claude 周额度已用完，预计 12-13 08:00 UTC 重置后重试' },
    ]
    const api = {
      '/me': { user: 'demo', csrf: '' }, '/conversations': [group], '/bots': bots,
      '/projects': [project], '/projects/cadora': project, '/projects/cadora/bots': bots,
      '/projects/cadora/tasks': tasks,
      '/projects/cadora/overview': { segments: {
        tasks: { data: tasks }, spaces: { data: seed.spaces }, inbox: { data: [] }, spend: { data: {} },
      } },
    }
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      if (!pathname.startsWith('/api/v1/')) return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname) })
      return route.fulfill({ json: api[pathname.slice('/api/v1'.length)] ?? [] })
    })
    async function follow(link) {
      await expect(link).toBeVisible()
      if (process.env.CADORA_SINGLE_PROCESS) await link.evaluate(el => el.click())
      else await link.click()
    }
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (out) await page.screenshot({ path: join(out, name + '-' + width + '.png') })
    }
    await page.goto(origin + '/#/p/cadora/group?tab=queue')
    await expect(page.getByTestId('kanban-board')).toBeVisible()
    await expect(page).toHaveURL(/tab=board/)
    for (const id of ['T-166', 'T-167']) {
      const reason = page.locator(`[data-task-id="${id}"]`).getByRole('button', { name: '排队原因' })
      if (await reason.isVisible()) await follow(reason)
    }
    await expect(page.getByText(/队列第 2 位 · 高优先级 · T-125 第 2 步/).first()).toBeVisible()
    await expect(page.locator('[data-lane-list=todo]')).not.toContainText('接入看板设计')
    await expect(page.getByRole('region', { name: '等待中' })).toContainText('依赖 T-161')
    await capture('board')
    await follow(width <= 768 ? page.getByTestId('group-view-switcher') : page.getByTestId('group-bar').getByRole('button', { name: '更多' }))
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(page.getByRole('menuitem', { name: '任务队列' })).toHaveCount(0)
    await capture('menu')
    expect(errors).toEqual([])
  } finally {
    await browser.close()
  }
}
