// cadora: T-705 C2
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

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
      // Cards slide in by a few pixels when the board loads; measure the resting layout, not that animation.
      await board.evaluate(el => Promise.all(el.getAnimations({ subtree: true })
        .filter(animation => animation.animationName === 'ui-list-enter')
        .map(animation => animation.finished.catch(() => {}))))
      const elements = [summary, board, task]
      if (width > 768) elements.push(page.getByTestId('status-filter-count-running'), page.locator('#board-search'))
      const scrollPosition = await main.evaluate(el => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
      assert.ok(scrollPosition > 0, `${width}px: the fixture must scroll`)
      const before = await geometry(elements)

      await trigger.click()
      const firstBot = detail.getByRole('listitem').first()
      await expect(firstBot).toContainText(/运行 \d+/)
      await assertStable(elements, before, `${width}px · 展开`)
      assert.equal(await main.evaluate(el => el.scrollTop), scrollPosition, `${width}px: opening details moved the board scroll position`)

      // Refresh the displayed counts in place while the floating details are open.
      await context.setOffline(true)
      await expect(trigger).toContainText('未知')
      await expect(trigger).not.toContainText('运行中')
      await expect(firstBot).toContainText('运行 未知')
      await assertStable(elements, before, `${width}px · 数量变为未知`)
      await context.setOffline(false)
      await expect(firstBot).toContainText(/运行 \d+/)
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
