// cadora: T-704 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()

async function positions(panel, board, firstTask) {
  const summary = await panel.boundingBox()
  const content = await board.boundingBox()
  const task = await firstTask.boundingBox()
  return { top: summary.y, height: summary.height, boardTop: content.y, taskTop: task.y }
}

function assertStable(before, after, context) {
  for (const key of Object.keys(before)) {
    assert.ok(Math.abs(after[key] - before[key]) < 1, `${context}: ${key} moved from ${before[key]} to ${after[key]}`)
  }
}

try {
  for (const width of [1280, 1024, 768, 500, 390, 375, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 600 }, hasTouch: width <= 768 })
    try {
      await page.goto(`${base}/#/p/cadora/group?tab=board`)
      const board = page.getByTestId('kanban-board')
      const firstTask = board.locator('.task-card').first()
      const panel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
      const trigger = panel.getByRole('button', { name: /运行中.*排队/ })
      const detail = page.getByRole('dialog', { name: 'Bot 槽位详情' })
      await expect(firstTask).toBeVisible()
      await expect(trigger).toBeVisible()
      await expect.poll(() => firstTask.evaluate(el => el.getAnimations().some(a => a.animationName === 'ui-list-enter')),
        { timeout: 5_000, message: '首张任务卡入场动画应在记录位置前结束' }).toBe(false)
      assert.equal(await panel.evaluate(el => {
        const height = getComputedStyle(el).getPropertyValue('--ui-control-h-touch')
        return el.getBoundingClientRect().height === Number.parseFloat(height)
      }), true, `${width}px · 摘要行应按控件 token 预留高度`)
      const closed = await positions(panel, board, firstTask)
      await trigger.click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      assertStable(closed, await positions(panel, board, firstTask), `${width}px · 展开`)
      const bots = detail.getByRole('listitem')
      await expect(bots.first()).toBeVisible()
      const count = await bots.count()
      await page.keyboard.press('Escape')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      assertStable(closed, await positions(panel, board, firstTask), `${width}px · 收起`)

      const main = page.getByRole('main')
      const scrolled = await main.evaluate(el => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
      assert.ok(scrolled > 0, `${width}px · 看板应有滚动内容`)
      const pinned = await positions(panel, board, firstTask)
      await trigger.click()
      await expect(detail).toBeVisible()
      assertStable(pinned, await positions(panel, board, firstTask), `${width}px · 滚到底后展开`)
      await page.keyboard.press('Escape')
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      assertStable(pinned, await positions(panel, board, firstTask), `${width}px · 滚到底后收起`)
      await main.evaluate(el => { el.scrollTop = 0 })

      // Change a real mock Bot through project settings. Hash navigation keeps the same mock session.
      await page.evaluate(() => { location.hash = '/p/cadora/settings' })
      await page.locator('#disabled-bots').click()
      const enable = page.locator('#project-bot-enabled-cad-design-2')
      await expect(enable).toHaveAttribute('aria-checked', 'false')
      await enable.click()
      const enabled = page.getByRole('list', { name: '已启用的 Bot' }).locator('#project-bot-enabled-cad-design-2')
      await expect(enabled).toHaveAttribute('aria-checked', 'true')
      await expect(enabled).toBeEnabled()
      await page.evaluate(() => { location.hash = '/p/cadora/group?tab=board' })
      await expect(trigger).toBeVisible()
      await main.evaluate(el => { el.scrollTop = 0 })
      await trigger.click()
      await expect(bots).toHaveCount(count + 1)
      assertStable(closed, await positions(panel, board, firstTask), `${width}px · Bot 数量增加`)
    } finally {
      await page.close()
    }
  }
  console.log('ok t703-slot-cls')
} finally {
  await browser.close()
}
