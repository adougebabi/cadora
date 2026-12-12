// vite build && node e2e/t77-running.mjs ../artifacts/T-77 [previous-dist]
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [out, previous] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const seed = JSON.parse(await readFile(new URL('../../internal/seed/demo.json', import.meta.url)))
const origin = 'http://cadora.test'
const project = { ...seed.projects[0], name: 'cadora' }
const bots = seed.bots.filter(b => b.projectId === 'cc').map(b => ({
  ...b, status: b.role === 'dev' ? 'working' : 'idle',
}))
expect(bots.filter(b => b.status === 'working')).toHaveLength(2)
const group = { id: 'group:cc', projectId: 'cc', kind: 'group', title: 'cadora', unread: 0 }
const titles = ['项目配置同步', '任务详情页', '聊天卡片整理', '看板已完成列开关']
const tasks = [74, 72, 71, 70].map((n, i) => ({
  id: 'T-' + n, projectId: 'cc', kind: 'dev', title: titles[i], state: 'developing',
  botId: 'cc-dev-' + (1 + i % 2), flags: [], criteria: [], deps: [], updatedAt: Date.now(), reworkCount: 0,
}))
const api = {
  '/me': { user: 'demo', csrf: '' },
  '/conversations': [group],
  '/bots': bots,
  '/projects': [project],
  '/projects/cc': project,
  '/projects/cc/bots': bots,
  '/projects/cc/tasks': tasks,
  '/projects/cc/overview': { segments: {
    tasks: { data: tasks }, spaces: { data: seed.spaces }, inbox: { data: [] }, spend: { data: {} },
  } },
}

async function check(width, root, before = false) {
  const browser = await chromium.launch({
    args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [],
  })
  try {
    const page = await browser.newPage({ viewport: { width, height: 980 }, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    let polls = 0
    let standalone = 0
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      if (!pathname.startsWith('/api/v1/')) {
        return route.fulfill({ path: join(root, pathname === '/' ? 'index.html' : pathname) })
      }
      const path = pathname.slice('/api/v1'.length)
      if (path.endsWith('/overview')) polls++
      if (path.endsWith('/tasks')) standalone++
      return route.fulfill({ json: api[path] ?? [] })
    })
    const badge = page.locator('.rail-nav-row').filter({ hasText: 'cadora · 项目组' })
    const count = page.getByTestId('lane-count-doing')
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready)
      if (out) await page.screenshot({ path: join(out, name + '-' + width + '.png') })
    }
    if (width < 1024) {
      await page.goto(origin + '/#/')
      await page.getByRole('button', { name: '项目导航' }).click()
      await expect(badge).toContainText('4 运行中')
      await capture('projects')
      await page.keyboard.press('Escape')
    }
    await page.goto(origin + '/#/p/cc/group?tab=board')
    await expect(count).toHaveText('4')
    await expect(page.locator('[data-lane-list="doing"] > li[data-task-id]')).toHaveCount(4)
    await count.evaluate(el => el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }))
    if (width >= 1024) {
      await expect(badge).toContainText(before ? '2 运行中' : '4 运行中')
      expect(standalone).toBe(0)
    }
    await capture(before ? 'before' : 'board')
    if (!before && width >= 1024) {
      // T-128 C6. Use the production HTTP client and update both overview segments.
      const rail = page.locator('.rail-compact')
      const inbox = api['/projects/cc/overview'].segments.inbox
      for (const [n, states] of [
        [4, ['designing', 'contracting', 'verifying', 'integrating']],
        [2, ['done', 'ready', 'verifying', 'integrating']],
        [0, ['done', 'ready', 'triage', 'awaiting_merge']],
      ]) {
        await page.getByLabel('收起项目导航').click()
        const next = polls + 1
        inbox.data = Array.from({ length: n === 4 ? 100 : n }, (_, i) => ({ id: String(i) }))
        tasks.forEach((t, i) => { t.state = states[i] })
        await expect.poll(() => polls).toBe(next)
        await expect(count).toHaveText(String(n))
        await expect(page.locator('[data-lane-list="doing"] > li[data-task-id]')).toHaveCount(n)
        if (n) {
          await expect(rail.locator('.rail-running')).toBeVisible()
          await expect(rail.locator('.rail-pending')).toHaveText(n === 4 ? '99+' : String(n))
        } else {
          await expect(rail.locator('.rail-running, .rail-pending')).toHaveCount(0)
        }
        await rail.getByLabel(/展开项目导航/).click()
        if (n) await expect(badge).toContainText(n + ' 运行中')
        else await expect(badge).not.toContainText('运行中')
        expect(polls).toBe(next)
      }
      await capture('idle')
      await page.getByRole('button', { name: '只看运行中的项目' }).click()
      await expect(badge).toHaveCount(0)
    }
    expect(errors).toEqual([])
    console.log(width, before ? 'before' : 'after', 'OK')
  } finally {
    await browser.close()
  }
}

if (previous) await check(1600, previous, true)
for (const width of [375, 768, 1600]) await check(width, dist)
