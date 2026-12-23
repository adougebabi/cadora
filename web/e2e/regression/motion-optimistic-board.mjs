// cadora: T-717 C1 C2 C3
// Check the visible order after pinning or keyboard reordering, including rollback and conflict recovery.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const timeout = 10_000
const preview = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const browser = await chromium.launch({ timeout }).catch(error => {
  preview.close()
  throw error
})
const boardUrl = scenario => `${preview.base}/?motion-order=${scenario}#/p/cadora/group?tab=board`
const toasts = {
  success: id => `${id} 已置顶`,
  error: () => '排序未能保存，已恢复原来的顺序，请稍后重试',
  conflict: () => '任务顺序已变化，已同步最新结果',
}

async function showTodoLane(page, step, width) {
  if (width < 768) {
    const header = page.getByTestId('group-bar')
    await step(header.getByRole('button', { name: '更多', exact: true }), target => target.click())
    await step(page.getByRole('menuitem', { name: '筛选任务' }), target => target.click())
    await step(page.locator('[data-lane-tab="todo"][role="tab"]'), target => target.click())
  }
  await step(todoCards(page).first(), target => expect(target).toBeVisible({ timeout }))
}

const todoCards = page => page.locator('li.task-card[data-lane="todo"]:visible')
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
        const pinnable = todoCards(page).filter({ has: page.locator('[data-pin-button]') })
        await step(pinnable.first(), target => expect(target).toBeVisible({ timeout }))
        const before = await laneOrder(todoCards(page))
        assert.ok(before.length > 2, `${context}: 待开发列至少要有 3 张可排序卡片，实际 ${before.length}`)
        const target = (await laneOrder(pinnable)).at(-1)
        assert.ok(target && target !== before[0], `${context}: 没有可置顶的非首位卡片`)
        await step(pinnable.last().locator('[data-pin-button]'), button => button.click())
        await expectToast(page, step, toasts[scenario](target))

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
      } finally {
        await page.close()
      }
    }
  }
  // Move the last sortable card up one slot using the keyboard.
  for (const scenario of ['success', 'error']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
    const step = waitDiagnostics(page, timeout)
    const context = `1280px · 键盘排序 · ${scenario}`
    try {
      await step(boardUrl(scenario), url => page.goto(url))
      await showTodoLane(page, step, 1280)
      const handle = todoCards(page).and(page.locator('[data-sortable="true"]')).locator('[data-drag-handle]').last()
      await step(handle, target => expect(target).toBeVisible({ timeout }))
      const before = await laneOrder(todoCards(page))
      const moved = await step(handle, target => target.evaluate(el => el.closest('li').dataset.taskId))
      const index = before.indexOf(moved)
      assert.ok(index > 0, `${context}: 待移动卡片 ${moved} 必须有上一项，实际 ${before}`)
      const expected = [...before.slice(0, index - 1), moved, before[index - 1], ...before.slice(index + 1)]
      await step(handle, target => target.focus())
      await page.keyboard.press('Space')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Space')
      const message = scenario === 'success' ? `${moved} 已移到第 ${index} 位` : toasts.error()
      await expectToast(page, step, message)
      await expectOrder(page, step, scenario === 'success' ? expected : before, `${context}: 键盘排序后的可见顺序`)
    } finally {
      await page.close()
    }
  }
  console.log('ok motion-optimistic-board')
} finally {
  await browser.close()
  preview.close()
}
