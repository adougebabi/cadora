// T-246: vite build && node e2e/t100-queue.mjs --sidebar-next ../artifacts/T-246
// vite build && node e2e/t100-queue.mjs ../artifacts/T-100
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [out] = process.argv.slice(2).filter(arg => arg !== '--sidebar-next')
if (out) await mkdir(out, { recursive: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url)))
const origin = 'http://cadora.test'
const project = { ...seed.projects[0], name: 'cadora' }
const bots = seed.bots.filter(b => b.projectId === 'cc')
const group = { id: 'group:cc', projectId: 'cc', kind: 'group', title: 'cadora', unread: 0 }
for (const width of [375, 768, 1280]) {
  const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [] })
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
      { ...task, id: 'T-99', title: '运行中数与空间占用按真实运行统计', queueRank: 1 },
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
    if (process.argv.includes('--sidebar-next')) {
      const next = page.locator('.rail-next')
      async function check(text) {
        await page.reload()
        await expect(page.locator('main').getByText('新建任务').first()).toBeVisible()
        if (width <= 768) await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })))
        await expect(next).toHaveText(text)
        await expect(next).toBeInViewport({ ratio: 1 })
        await expect(next).toHaveCSS('white-space', 'nowrap')
        await expect(next).toHaveCSS('text-overflow', 'ellipsis')
        expect(await page.locator('.rail-sidebar').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      }
      await page.goto(origin + '/#/p/cc/group?tab=board')
      await check('下一个：T-99 ' + tasks[2].title)
      await expect(next).toHaveAttribute('title', '下一个：T-99 ' + tasks[2].title)
      await page.waitForTimeout(450)
      if (out) await page.screenshot({ path: join(out, 'sidebar-' + width + '.png') })
      tasks[2].queueRank = 3
      task.queueRank = 1
      await check('下一个：T-100 ' + task.title)
      tasks[0].state = 'done'
      tasks[2].state = 'canceled'
      tasks[1].queueWait = 'dependency'
      tasks.push({ ...task, id: 'T-102', state: 'ready', queueWait: 'quota' })
      await check('暂无排队')
      tasks.splice(0)
      await check('暂无排队')
      if (width === 1280) {
        await page.getByLabel('收起项目导航').evaluate(el => el.click())
        await expect(page.locator('.rail-compact')).toHaveCSS('width', '56px')
        await expect(next).toHaveCount(0)
      }
      expect(errors).toEqual([])
      continue
    }
    const row = page.locator('.rail-nav-row').filter({ hasText: 'T-100' })
    const detail = page.locator('[role=status]').filter({ hasText: '队列第' })
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (out) await page.screenshot({ animations: 'disabled', path: join(out, name + '-' + width + '.png') })
    }
    async function openNavigation() {
      if (width <= 768) await page.getByRole('button', { name: '项目导航', exact: true }).click()
    }
    for (let rank = 4; rank <= 30; rank++) {
      tasks.push({ ...task, id: 'T-' + (100 + rank), queueRank: rank })
    }
    // T-127 C1–C6. Keep a running task and a dependency hold across both snapshots.
    const running = { ...task, id: 'T-101', title: '同步项目配置', state: 'developing', queueRank: undefined, waiting: undefined }
    const hold = { ...task, id: 'T-102', title: '整理依赖', queueRank: undefined, queueWait: 'dependency', waiting: '依赖 T-101' }
    tasks.push(running, hold)
    const sidebar = page.locator('.rail-sidebar')
    const team = sidebar.locator('.rail-team')
    async function checkNavigation(n) {
      await openNavigation()
      await expect(team.locator('.rail-count')).toHaveText('1 运行中 · ' + n + ' 排队')
      await expect(sidebar.locator('.rail-nav-row')).toHaveCount(2)
      await expect(sidebar.locator('.rail-next')).toHaveText('下一个：T-99 ' + tasks[2].title)
      await expect(sidebar).not.toContainText(/队列第|槽位|合并后|排队任务|同步项目配置|整理依赖/)
      await page.evaluate(() => document.fonts.ready)
      await expect(sidebar).toBeInViewport({ ratio: 0.999 })
      expect(await sidebar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await team.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      return sidebar.locator('.rail-projects').evaluate(el => el.scrollHeight)
    }
    await page.goto(origin + '/#/p/cc/pm')
    const before = await checkNavigation(30)
    tasks.splice(3, 27)
    await page.reload()
    expect(await checkNavigation(3)).toBe(before)
    await capture('sidebar')
    await team.click()
    await expect(page).toHaveURL(/group\?tab=board/)
    await expect(page.getByTestId('lane-count-doing')).toHaveText('1')
    await expect(page.locator('[data-lane-list="todo"] > li[data-task-id]')).toHaveCount(3)
    await expect(page.locator('[data-task-id="T-102"]').first()).toBeVisible()
    tasks.splice(3)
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
    await page.goto(origin + '/#/p/cc/group?tab=board')
    tasks.splice(1)
    await page.reload()
    await openNavigation()
    await expect(team.locator('.rail-count')).toHaveText('1 运行中')
    tasks.splice(0, 1, { ...task, state: 'ready', queueRank: 1 })
    await page.reload()
    await openNavigation()
    await expect(team.locator('.rail-count')).toHaveText('1 排队')
    tasks.splice(0)
    await page.reload()
    await openNavigation()
    await expect(team).toBeVisible()
    await expect(page.getByTestId('lane-count-doing')).toHaveText('0')
    await expect(team.locator('.rail-count')).toHaveCount(0)
    await expect(sidebar.locator('.rail-next')).toHaveText('暂无排队')
    expect(errors).toEqual([])
  } finally {
    await browser.close()
  }
}
