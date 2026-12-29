// cadora: T-846 C1
// cadora: T-846 C2
// cadora: T-846 C3
// cadora-routes: / /p/cadora/group /p/cadora/task /spaces
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'
import { expect } from '@playwright/test'

const base = new URL(process.argv[2]).href.replace(/\/$/, '')
const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? evidenceDir + '/browser.cjs' : '../../../internal/space/browser.cjs')
const boardUrl = `${base}/#/p/cadora/group?tab=board`
let browser
before(async () => { browser = await launch() })
after(async () => { await browser?.close() })

async function openBatch(page, scenario) {
  // Seed the same states in both builds, before the mock API loads and derives activity.
  await page.addInitScript(scenario => {
    const clone = window.structuredClone.bind(window)
    window.structuredClone = (value, options) => {
      const copy = clone(value, options)
      if (!Array.isArray(copy) || !copy.some(task => task?.id === 'T-91108' && task?.projectId === 'cadora')) return copy
      const task = (id, kind, state, title, parentId) => ({
        id, projectId: 'cadora', kind, state, title, parentId,
        criteria: [], deps: [], flags: [], labels: [], reworkCount: 0, updatedAt: Date.now(),
      })
      const active = scenario !== 'queued'
      const states = { 838: 'integrating', 843: 'verifying', 844: scenario === 'mixed' ? 'ready' : 'developing' }
      return [
        ...copy.filter(task => task.projectId !== 'cadora'),
        // Also cover a queued batch whose saved parent state still says developing.
        task('T-836', 'parent', active ? 'triage' : 'developing', '问题反馈支持 GitHub App 设备流授权'),
        ...Array.from({ length: 8 }, (_, index) => {
          const number = 837 + index
          return task(`T-${number}`, 'dev', (active && states[number]) || (index % 2 ? 'triage' : 'ready'),
            `设备流子任务 ${number}`, 'T-836')
        }),
        task('T-846', 'dev', 'verifying', '独立验收任务'),
        task('T-847', 'dev', 'ready', '独立排队任务'),
      ]
    }
  }, scenario)
  await page.goto(boardUrl)
  const board = page.getByTestId('kanban-board')
  const parentCard = board.locator('.task-card[data-task-id="T-836"]')
  await expect(parentCard).toBeVisible()
  const sidebar = page.getByRole('complementary', { name: '项目导航' })
  return { board, parentCard, running: sidebar.getByRole('region', { name: '进行中' }), queued: sidebar.getByRole('region', { name: '排队中' }) }
}

const thread = (group, id) => group.locator(`a[href$="thread=${id}"]`)
const phases = { 838: '合并中', 843: '验收中', 844: '开发中' }

test('T-846 C1: 侧栏展开运行的子任务，看板继续聚合', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  try {
    const { board, parentCard, running, queued } = await openBatch(page, 'active')
    await expect(thread(running, 'T-838')).toBeVisible()
    await expect(thread(running, 'T-836')).toHaveCount(0)
    await expect(thread(queued, 'T-836')).toHaveCount(0)
    await expect(thread(running, 'T-837')).toHaveCount(0)
    await expect(thread(running, 'T-846')).toHaveText('独立验收任务')
    await expect(thread(queued, 'T-847')).toHaveText('独立排队任务')
    await expect(running.getByRole('link')).toHaveCount(4)
    for (const [number, phase] of Object.entries(phases)) {
      await expect(thread(running, `T-${number}`)).toContainText(`属于 T-836 · ${phase}`)
      await expect(board.locator(`.task-card[data-task-id="T-${number}"]`)).toHaveCount(0)
    }
    await expect(page.getByTestId('status-filter-count-running')).toHaveText('4')
    await page.getByTestId('status-filters').getByRole('button', { name: /^运行中/ }).click()
    await expect(board.locator('.task-card')).toHaveCount(2)
    await expect(parentCard).toBeVisible()
    await parentCard.locator('[data-subtask-toggle]').click()
    for (const [number, phase] of Object.entries(phases)) {
      await expect(parentCard.locator(`[data-subtask-id="T-${number}"]`)).toContainText(phase)
    }
    await page.goto(`${base}/#/p/cadora/task/T-836`)
    await expect(page.locator('[data-parent-status]')).toHaveText('进行中')
    await expect(page.locator('[data-subtask-id="T-843"]')).toContainText('验收中')
    await page.goto(`${base}/#/spaces`)
    await expect(page.getByText(/cadora · 进行中 4/i)).toBeVisible()
    await page.setViewportSize({ width: 375, height: 844 })
    await page.goto(`${base}/#/`)
    await expect(thread(running, 'T-838')).toContainText('属于 T-836 · 合并中')
    await expect(running.getByRole('link')).toHaveCount(4)
  } finally {
    await page.close()
  }
})

test('T-846 C2: 全部子任务未开工时父任务只进排队', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  try {
    const { parentCard, running, queued } = await openBatch(page, 'queued')
    await expect(thread(running, 'T-846')).toBeVisible()
    await expect(thread(running, 'T-836')).toHaveCount(0)
    await expect(running.getByRole('link')).toHaveCount(1)
    await expect(thread(queued, 'T-836')).toBeVisible()
    await expect(queued.getByRole('link')).toHaveCount(2)
    await expect(parentCard).toHaveAttribute('data-lane', 'todo')
  } finally {
    await page.close()
  }
})

test('T-846 C3: 混合批次的子任务分别进入进行中和排队中', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  try {
    const { parentCard, running, queued } = await openBatch(page, 'mixed')
    await expect(thread(queued, 'T-844')).toContainText('属于 T-836 · 待开发')
    await expect(thread(queued, 'T-840')).toContainText('属于 T-836 · 待分诊')
    await expect(thread(running, 'T-838')).toContainText('属于 T-836 · 合并中')
    await expect(thread(running, 'T-843')).toContainText('属于 T-836 · 验收中')
    await expect(thread(running, 'T-844')).toHaveCount(0)
    await expect(thread(running, 'T-836')).toHaveCount(0)
    await expect(thread(queued, 'T-836')).toHaveCount(0)
    await expect(running.getByRole('link')).toHaveCount(3)
    await expect(queued.getByRole('link')).toHaveCount(7)
    await expect(page.getByTestId('status-filter-count-running')).toHaveText('3')
    await expect(parentCard).toHaveAttribute('data-lane', 'doing')

    await page.setViewportSize({ width: 375, height: 844 })
    await page.goto(`${base}/#/`)
    await expect(thread(queued, 'T-844')).toContainText('属于 T-836 · 待开发')
    await expect(running.getByRole('link')).toHaveCount(3)
  } finally {
    await page.close()
  }
})
