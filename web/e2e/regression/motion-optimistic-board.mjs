// cadora: T-717 C1 C2 C3, T-753 C2
// Check the visible order after pinning or keyboard reordering, including rollback and conflict recovery.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'
import { mockScenarioUrl } from '../mock-scenarios.mjs'
import { boardKeyboardTaskId, boardPinTaskId } from '../../src/mock/scenarios.ts'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const require = createRequire(import.meta.url)
const launch = require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')

const timeout = 10_000
const preview = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const browser = await launch({ timeout }).catch(error => {
  preview.close()
  throw error
})
function boardUrl(scenario) {
  const url = new URL(mockScenarioUrl(preview.base, 'board'))
  url.searchParams.set('motion-order', scenario)
  // Keep the fixture active on reload even if the router rewrites the hash search.
  url.searchParams.set('mock-scenario', 'board')
  return url.href
}
const toasts = {
  success: id => `${id} 已置顶`,
  error: () => '排序未能保存，已恢复原来的顺序，请稍后重试',
  conflict: () => '任务顺序已变化，已同步最新结果',
}

async function showTodoLane(page, step, width) {
  const board = page.getByTestId('kanban-board')
  await step(board, target => expect(target, 'board 场景未打开看板').toBeVisible({ timeout }))
  if (width < 768) {
    await step(page.locator('[data-lane-tab="todo"][role="tab"]'), target => target.click())
  } else {
    const more = board.locator('[data-lane="todo"]').getByRole('button', { name: /^查看其余 \d+ 项$/ })
    await step(more, target => target.click())
  }
  await step(todoCard(page, 'T-75301'), target =>
    expect(target, 'board 场景未渲染待开发验收卡 T-75301').toBeVisible({ timeout }))
  await step(todoCards(page), target =>
    expect.poll(() => target.count(), { timeout, message: 'board 场景应渲染至少 12 张待开发任务卡' }).toBeGreaterThanOrEqual(12))
  await step(page.getByRole('main'), target =>
    expect.poll(() => target.evaluate(el => el.scrollHeight - el.clientHeight),
      { timeout, message: 'board 场景的看板应超过一屏，可纵向滚动' }).toBeGreaterThan(0))
}

const todoCards = page => page.locator('li.task-card[data-lane="todo"]:visible')
const todoCard = (page, id) => todoCards(page).and(page.locator(`[data-task-id="${id}"]`))
const laneOrder = cards => cards.evaluateAll(elements => elements.map(card => card.dataset.taskId))
const expectOrder = (page, step, order, message) => step(todoCards(page), cards =>
  expect.poll(() => laneOrder(cards), { timeout, message }).toEqual(order))
const expectToast = (page, step, message) => step(
  page.locator('[data-sonner-toast]').getByText(message, { exact: true }),
  target => expect(target).toBeVisible({ timeout }),
)

try {
  for (const width of [1280, 375]) {
    for (const scenario of ['success', 'error', 'conflict']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
      const step = waitDiagnostics(page, timeout)
      const context = `${width}px · ${scenario}`
      try {
        await step(boardUrl(scenario), url => page.goto(url))
        await showTodoLane(page, step, width)
        const target = boardPinTaskId
        const before = await laneOrder(todoCards(page))
        assert.ok(before.indexOf(target) > 0, `${context}: 验收卡 ${target} 应在非首位，实际 ${before}`)
        const mobile = width < 768
        if (mobile) {
          const title = await step(todoCard(page, target).getByRole('heading'), heading => heading.innerText())
          const open = page.getByRole('button', { name: '调整待办顺序', exact: true })
          await step(open, button => button.click())
          const sheet = page.getByRole('dialog', { name: '调整待办顺序', exact: true })
          const row = sheet.locator('[data-reorder-row]').filter({ has: page.getByText(title, { exact: true }) })
          const pin = row.getByRole('button', { name: '置顶', exact: true })
          await step(pin, button => expect(button, `验收卡 ${target} 应有置顶按钮`).toBeVisible({ timeout }))
          await step(pin, button => button.click())
          await step(sheet.getByTestId('reorder-save'), button => button.click())
          await expectToast(page, step, scenario === 'success' ? '待办顺序已保存' : toasts[scenario](target))
          if (scenario !== 'success') {
            await step(sheet.getByRole('button', { name: '取消', exact: true }), button => button.click())
          }
          await step(sheet, dialog => expect(dialog).toBeHidden({ timeout }))
        } else {
          const pin = todoCard(page, target).locator('[data-pin-button]')
          await step(pin, button => expect(button, `验收卡 ${target} 应有置顶按钮`).toBeVisible({ timeout }))
          await step(pin, button => button.click())
          await expectToast(page, step, toasts[scenario](target))
        }

        let after
        if (scenario === 'success') {
          after = [target, ...before.filter(id => id !== target)]
          await expectOrder(page, step, after, `${context}: 置顶后的待开发顺序`)
        } else if (scenario === 'error') {
          after = before
          await expectOrder(page, step, before, `${context}: 保存失败后应恢复原顺序`)
        } else {
          await step(todoCards(page), cards => expect.poll(async () => {
            after = await laneOrder(cards)
            return after.length === before.length && after[0] !== target
              && after.some((id, index) => id !== before[index])
          }, { timeout, message: `${context}: 冲突后应显示 mock 的新顺序，当前尝试置顶 ${target}` }).toBe(true))
        }
        // The mock keeps its queue in localStorage, so a reload shows what the server saved.
        await step(boardUrl(scenario), () => page.reload())
        await showTodoLane(page, step, width)
        await expectOrder(page, step, after, `${context}: 刷新后应保留 mock 保存的顺序`)
        console.log(`ok ${context} · 置顶和刷新`)
      } finally {
        await page.close()
      }
    }
  }
  // Move the dedicated fixture card up one slot using the keyboard.
  for (const scenario of ['success', 'error']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
    const step = waitDiagnostics(page, timeout)
    const context = `1280px · 键盘排序 · ${scenario}`
    try {
      await step(boardUrl(scenario), url => page.goto(url))
      await showTodoLane(page, step, 1280)
      const moved = boardKeyboardTaskId
      const card = todoCard(page, moved)
      await step(card, target => expect(target).toHaveAttribute('data-sortable', 'true', { timeout }))
      const handle = card.locator('[data-drag-handle]')
      await step(handle, target => expect(target).toBeVisible({ timeout }))
      const before = await laneOrder(todoCards(page))
      const index = before.indexOf(moved)
      assert.ok(index > 0, `${context}: 待移动卡片 ${moved} 必须有上一项，实际 ${before}`)
      const expected = [...before.slice(0, index - 1), moved, before[index - 1], ...before.slice(index + 1)]
      await step(handle, async target => {
        await target.focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Space')
      })
      const message = scenario === 'success' ? `${moved} 已移到第 ${index} 位` : toasts.error()
      await expectToast(page, step, message)
      await expectOrder(page, step, scenario === 'success' ? expected : before, `${context}: 键盘排序后的可见顺序`)
      console.log(`ok ${context}`)
    } finally {
      await page.close()
    }
  }
  console.log('ok motion-optimistic-board')
} finally {
  await browser.close()
  preview.close()
}
