// cadora: T-705 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()

async function geometry(elements) {
  return Promise.all(elements.map(async element => Object.values(await element.boundingBox())))
}

async function assertStable(elements, before, context) {
  const after = await geometry(elements)
  for (const [index, box] of before.entries()) {
    assert.ok(box.every((value, side) => Math.abs(after[index][side] - value) < 1),
      `${context}: ${elements[index]} moved or resized from ${box} to ${after[index]}`)
  }
}

try {
  for (const width of [390, 500, 768, 1024, 1280, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 600 }, hasTouch: width <= 768 })
    try {
      const page = await context.newPage()
      await page.goto(`${base}/#/p/cadora/group?tab=board`)
      const main = page.getByRole('main')
      const board = page.getByTestId('kanban-board')
      const task = board.locator('.task-card').first()
      const summary = page.getByRole('region', { name: 'Bot 槽位', exact: true })
      const trigger = summary.getByRole('button')
      const detail = page.getByRole('dialog', { name: 'Bot 槽位详情' })
      await expect(task).toBeVisible()
      await expect(trigger).toContainText(/运行中 \d+/)
      await expect.poll(() => task.evaluate(el => el.getAnimations().some(a => a.animationName === 'ui-list-enter')),
        { timeout: 5_000, message: '首张任务卡入场动画应在记录位置前结束' }).toBe(false)
      const elements = [summary, board, task]
      if (width > 768) elements.push(page.getByTestId('status-filter-count-running'), page.locator('#board-search'))
      const scrollPosition = await main.evaluate(el => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
      assert.ok(scrollPosition > 0, `${width}px: the fixture must scroll`)
      const before = await geometry(elements)

      await trigger.click()
      await expect(detail.getByRole('listitem').first()).toBeVisible()
      await assertStable(elements, before, `${width}px · 展开`)
      assert.equal(await main.evaluate(el => el.scrollTop), scrollPosition, `${width}px: opening details moved the board scroll position`)

      // Refresh the displayed counts in place while the floating details are open.
      await context.setOffline(true)
      await expect(trigger).toContainText('运行中 未知')
      await expect(detail.getByRole('listitem').first()).toContainText('运行 未知')
      await assertStable(elements, before, `${width}px · 数量变为未知`)
      await context.setOffline(false)
      await expect(trigger).toContainText(/运行中 \d+/)
      await assertStable(elements, before, `${width}px · 恢复数量`)

      await page.keyboard.press('Escape')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await assertStable(elements, before, `${width}px · 收起`)
      assert.equal(await main.evaluate(el => el.scrollTop), scrollPosition, `${width}px: closing details moved the board scroll position`)
    } finally {
      await context.close()
    }
  }
  console.log('ok t705-slot-cls')
} finally {
  await browser.close()
}
