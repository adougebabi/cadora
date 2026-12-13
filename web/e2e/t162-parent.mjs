// pnpm build && node e2e/t162-parent.mjs ../artifacts/T-162
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { projects, tasks as fixtures, bots, spaces } from '../src/mock/data.ts'

const tasks = structuredClone(fixtures.filter(task => task.projectId === 'cc'))
const parent = tasks.find(task => task.id === 'T-28')
Object.assign(parent, { kind: 'parent', state: 'triage', priority: 'medium', size: 'medium' })
tasks.push(
  { ...parent, id: 'T-101', title: '图片上传', summary: '', labels: [], queuePos: 2 },
  { ...parent, id: 'T-102', kind: 'dev', parentId: 'T-101', title: '上传进度', state: 'ready', botId: 'cc-dev-1', queueWait: 'quota', waiting: 'Codex 额度不足', deps: ['T-104'] },
  { ...parent, id: 'T-103', kind: 'design', parentId: 'T-101', title: '上传交互', state: 'done', queuePos: 0 },
  { ...parent, id: 'T-104', kind: 'dev', parentId: 'T-101', title: '上传接口', state: 'parked', botId: 'cc-dev-2', parkedReason: '执行失败，等你决定', deps: ['T-103'] },
)
const responses = {
  '/me': { user: 'Alex', csrf: '' },
  '/projects': projects,
  '/projects/cc': projects.find(project => project.id === 'cc'),
  '/projects/cc/tasks': tasks,
  '/projects/cc/bots': bots.filter(bot => bot.projectId === 'cc'),
  '/projects/cc/overview': { segments: { tasks: { data: tasks }, spaces: { data: spaces }, inbox: { data: [] }, spend: { data: { day: '2026-12-12', cost: 1, runs: 3, minutes: 12, pmTokens: 50, budget: 10 } } } },
  '/projects/cc/labels': { presets: [], custom: [] },
  '/bots': bots,
  '/spaces': spaces,
  ...Object.fromEntries(tasks.map(task => ['/tasks/' + task.id, task])),
}

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })

for (const width of [375, 768]) {
  const browser = await chromium.launch({
    args: process.env.CADORA_SINGLE_PROCESS ? ['--no-zygote', '--single-process', '--disable-gpu', '--disable-software-rasterizer'] : [],
  })
  try {
    const page = await browser.newPage({ viewport: { width, height: 960 }, serviceWorkers: 'block' })
    // Keep the mock change stream open across board and detail navigation.
    await page.addInitScript(() => {
      window.EventSource = class extends EventTarget {
        constructor() {
          super()
          queueMicrotask(() => this.dispatchEvent(new Event('open')))
        }
        close() {}
      }
    })
    await page.route(origin + '/**', route => {
      const { pathname } = new URL(route.request().url())
      if (pathname.endsWith('/verification')) return route.fulfill({ json: { checks: [], screenshots: [] } })
      if (pathname.startsWith('/api/v1/')) return route.fulfill({ json: responses[pathname.slice(7)] ?? [] })
      return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname) })
    })
    const capture = async name => {
      if (out && process.env.CADORA_SINGLE_PROCESS) {
        await page.emulateMedia({ media: 'screen' })
        await page.pdf({ width: width + 'px', height: '1350px', printBackground: true, pageRanges: '1', path: join(out, name + '-' + width + '.pdf') })
      } else if (out) await page.screenshot({ path: join(out, name + '-' + width + '.png') })
    }
    // C1, C4 (U-15, C-12) 当父卡片折叠时，应显示完整统计和汇总状态。
    await page.goto(origin + '/#/p/cc/group?tab=board')
    const card = page.locator('li[data-task-id="T-28"]')
    await expect(card.locator('[data-parent-status]')).toHaveText('进行中')
    await expect(card.locator('[data-parent-levels]')).toContainText('最高优先级：高')
    await expect(card.locator('[data-parent-levels]')).toContainText('难度：低 1 / 中 2 / 高 0')
    await expect(card.locator('[data-tag]')).toHaveCount(0)
    await expect(card.locator('[data-subtask-toggle]')).toHaveAttribute('aria-expanded', 'false')
    await expect(card.locator('[data-subtask-progress]')).toHaveAttribute('data-subtask-progress', '1/3')
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(card).toContainText('父任务')
    await expect(card).not.toContainText('待分诊')
    await expect(page.locator('li[data-task-id="T-101"] [data-parent-status]')).toHaveText('有卡住')
    await capture('board')
    await page.locator('[data-lane-toggle="merge"]').evaluate(el => el.click())
    await expect(page.locator('li[data-task-id="T-31"] [data-parent-status]')).toHaveText('已完成')

    // C2 当打开父任务时，应逐行显示子任务标签和执行 bot。
    await page.goto(origin + '/#/p/cc/task/T-28')
    await expect(page.locator('[data-subtask-section]')).toBeVisible()
    await expect(page.locator('[data-parent-status]')).toHaveText('进行中')
    const section = page.locator('[data-subtask-section]')
    for (const [id, priority, size, bot] of [
      ['T-17', '中优先级', '中难度', '码头'],
      ['T-23', '高优先级', '中难度', '未分配'],
      ['T-25', '中优先级', '低难度', '小克'],
    ]) {
      const row = section.locator('[data-subtask-id="' + id + '"]')
      await expect(row.locator('[data-tag="priority"]')).toHaveText(priority)
      await expect(row.locator('[data-tag="difficulty"]')).toHaveText(size)
      await expect(row).toContainText(bot)
      expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await section.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await capture('subtasks')

    // C3 当进入子任务详情时，应显示该任务自己的两项标签。
    await page.goto(origin + '/#/p/cc/task/T-25')
    await expect(page.locator('[data-parent-link]')).toContainText('T-28')
    await expect(page.locator('[data-tag="priority"]')).toHaveText('中优先级')
    await expect(page.locator('[data-tag="difficulty"]')).toHaveText('低难度')
    await capture('detail')
    // T-163 C1–C5 (C-19, U-34, U-39) 当父卡折叠时，应可直接打开每个卡住的子任务。
    const click = async locator => {
      if (!process.env.CADORA_SINGLE_PROCESS) return locator.click()
      // Single-process Chromium may not produce animation frames for Playwright's stability check.
      await locator.evaluate(el => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' })
        const box = el.getBoundingClientRect()
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        if (!el.contains(target)) throw new Error('Click target is obscured')
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
      })
    }
    const board = origin + '/#/p/cc/group?tab=board'
    await page.goto(board)
    await expect(card).toBeVisible()
    await expect(card.locator('[data-blocked-subtasks]')).toHaveCount(0)
    const blocked = page.locator('li[data-task-id="T-101"]')
    const notice = blocked.locator('[data-blocked-subtasks]')
    await expect(notice).toContainText('2 个子任务卡住')
    await blocked.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await capture('blocked')
    for (const [id, bot, reason] of [['T-102', '码头', 'Codex 额度不足'], ['T-104', '小克', '执行失败，等你决定']]) {
      const link = notice.getByRole('link').filter({ hasText: id })
      await expect(link).toContainText(bot)
      await expect(link).toContainText(reason)
      await click(link)
      await expect(page.locator('[data-parent-link]')).toContainText('T-101')
      expect(page.url()).toContain('/task/' + id)
      await page.goto(board)
    }
    await click(blocked.locator('[data-subtask-toggle]'))
    const checkRows = async container => {
      const rows = container.locator('[data-subtask-id]')
      await expect(rows).toHaveCount(3)
      expect(await rows.evaluateAll(els => els.map(el => el.dataset.subtaskId))).toEqual(['T-103', 'T-104', 'T-102'])
      await expect(rows.nth(0)).toContainText('已完成')
      await expect(rows.nth(1).locator('.text-warning')).toContainText('执行失败，等你决定')
      await expect(rows.nth(2).locator('.text-warning')).toContainText('Codex 额度不足')
      expect(await container.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await checkRows(blocked)
    await page.goto(origin + '/#/p/cc/task/T-101')
    await checkRows(section)
    await section.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await capture('order')
    console.log(width, 'T-162 C1–C4, T-163 C1–C5 passed')
  } finally {
    await browser.close()
  }
}
