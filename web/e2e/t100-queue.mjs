// vite build && node e2e/t100-queue.mjs ../artifacts/T-100
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url)))
const origin = 'http://cadora.test'
const project = { ...seed.projects[0], name: 'cadora' }
const bots = seed.bots.filter(b => b.projectId === 'cc')
const group = { id: 'group:cc', projectId: 'cc', kind: 'group', title: 'cadora', unread: 0 }
for (const width of [375, 768, 1440]) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [] })
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const task = {
      id: 'T-100', projectId: 'cc', kind: 'dev', title: '排队任务写明位次与预计开始', state: 'ready',
      flags: [], criteria: [], deps: [], updatedAt: Date.now(), reworkCount: 0,
      queuePos: 12, queueRank: 3, waiting: '槽位已满（4/4），等待槽位空出',
    }
    const tasks = [
      task,
      { ...task, id: 'T-98', title: '修复任务筛选', queueRank: 2, waiting: '等 T-87 合并后再开工（它改了 web/，正在验收或合并），免得合并时冲突' },
      { ...task, id: 'T-99', title: '整理运行记录', queueRank: 1 },
    ]
    const api = {
      '/me': { user: 'demo', csrf: '' }, '/conversations': [group], '/bots': bots,
      '/projects': [project], '/projects/cc': project, '/projects/cc/bots': bots,
      '/tasks/T-100': { ...task, queueRank: 9 }, '/tasks/T-100/verification': { checks: [], screenshots: [] },
      '/projects/cc/tasks': tasks,
      '/projects/cc/overview': { segments: {
        tasks: { data: tasks }, spaces: { data: seed.spaces }, inbox: { data: [] }, spend: { data: {} },
      } },
    }
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      if (!pathname.startsWith('/api/v1/')) return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname) })
      return route.fulfill({ json: api[pathname.slice('/api/v1'.length)] ?? [] })
    })
    const row = page.locator('.rail-nav-row').filter({ hasText: 'T-100' })
    const detail = page.locator('[role=status]').filter({ hasText: '队列第' })
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (out) await page.screenshot({ path: join(out, name + '-' + width + '.png') })
    }
    async function openNavigation() {
      await page.goto(origin + '/#/p/cc/group?tab=board')
      if (width <= 768) await page.getByRole('button', { name: '项目导航', exact: true }).click()
    }
    for (let rank = 4; rank <= 30; rank++) {
      tasks.push({ ...task, id: 'T-' + (100 + rank), queueRank: rank })
    }
    await openNavigation()
    await expect(page.locator('.rail-count')).toHaveText('30 排队')
    const height = () => page.locator('.rail-projects').evaluate(el => el.offsetHeight)
    const before = await height()
    tasks.splice(3)
    await page.reload()
    if (width <= 768) await page.getByRole('button', { name: '项目导航', exact: true }).click()
    await expect(row).toHaveCount(0)
    await expect(page.locator('.rail-count')).toHaveText('3 排队')
    expect(await height()).toBe(before)
    await capture('sidebar')
    await page.locator('.rail-team').click()
    await page.locator('[data-task-id="T-100"]').getByText(task.title, { exact: true }).first().click()
    await expect(detail).toContainText('队列第 3 位槽位已满（4/4），等待槽位空出')
    await capture('detail')
    tasks[2].queueRank = 3
    task.queueRank = 1
    task.waiting = tasks[1].waiting
    await page.reload()
    await expect(detail).toContainText('队列第 1 位' + task.waiting)
    if (width >= 1024) await expect(page.locator('.rail-count')).toHaveText('3 排队')
    delete task.queueRank
    delete task.waiting
    task.state = 'developing'
    api['/tasks/T-100'] = task
    await page.reload()
    await expect(page.getByRole('heading', { name: task.title })).toBeVisible()
    await expect(detail).toHaveCount(0)
    await expect(row).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await browser.close()
  }
}
