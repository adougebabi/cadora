// cadora: T-705 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()

async function revealText(target, scroller, bars = []) {
  await expect(target).toBeVisible()
  // The header height reaches the scroll margin one frame after a resize, so scroll again until it has.
  await expect(() => revealOnce(target, scroller, bars)).toPass({ timeout: 5_000 })
}

async function revealOnce(target, scroller, bars) {
  await target.evaluate(el => el.scrollIntoView({ block: 'start', inline: 'nearest' }))
  const bounds = await scroller.boundingBox()
  const barBottoms = await Promise.all(bars.map(async bar => {
    const box = await bar.boundingBox()
    return box.y + box.height
  }))
  const top = Math.max(bounds.y, ...barBottoms)
  const line = await target.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || node.parentElement.closest('[aria-hidden="true"], .sr-only')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = [...range.getClientRects()].find(rect => rect.width > 0 && rect.height > 0)
      if (rect) return { top: rect.top, bottom: rect.bottom, text: node.textContent.trim() }
    }
    throw new Error('Expected rendered text')
  })
  assert.ok(line.top >= top - 1 && line.bottom <= bounds.y + bounds.height + 1,
    `${line.text}: first line at ${line.top}–${line.bottom} is outside ${top}–${bounds.y + bounds.height}`)
}

async function checkShortScrollport(page, main, bars) {
  const heights = await Promise.all(bars.map(async bar => (await bar.boundingBox()).height))
  const rowHeight = await main.evaluate(el => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ui-control-h-touch')))
  const height = Math.ceil(heights.reduce((sum, row) => sum + row, 0) + rowHeight)
  await page.setViewportSize({ width: page.viewportSize().width, height })
  await main.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(async () => {
    const viewport = await main.boundingBox()
    const lastBar = await bars.at(-1).boundingBox()
    return viewport.y + viewport.height - lastBar.y - lastBar.height
  }, { message: 'The pinned rows must leave room for content at the end of a short scrollport' })
    .toBeGreaterThanOrEqual(2 * rowHeight - 1)
}

try {
  for (const width of [390, 500, 768, 1024, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 600 }, hasTouch: width <= 768 })
    try {
      const main = page.getByRole('main')
      const primary = page.locator('[data-scroll-header="primary"]')
      const secondary = page.locator('[data-scroll-header="secondary"]')

      await page.goto(`${base}/#/projects/new`)
      const merge = page.getByRole('radiogroup', { name: '合并方式' })
      await expect(merge).toBeVisible()
      await checkShortScrollport(page, main, [primary])
      await revealText(merge, main, [primary])
      await revealText(page.getByRole('button', { name: '建好，去检查' }), main, [primary])

      await page.setViewportSize({ width, height: 600 })
      await page.goto(`${base}/#/p/cadora/group?tab=board`)
      const board = page.getByTestId('kanban-board')
      const card = board.locator('.task-card :is(h4 a, a[title])').first()
      await expect(card).toBeVisible()
      await checkShortScrollport(page, main, [primary, secondary])
      await revealText(card, main, [primary, secondary])

      await page.setViewportSize({ width, height: 480 })
      await page.goto('about:blank')
      await page.goto(`${base}/#/p/cadora/group`)
      const log = page.locator('#group-chat-scroll')
      const messages = log.locator('[data-message-id]')
      await expect(messages.last()).toBeInViewport()
      const header = main.locator('header:has(h1)').first()
      const bars = [header]
      // The center of a short viewport can land on a scrollable block inside a message, so look for a point beside them.
      const gutter = await log.evaluate(el => {
        const viewport = el.getBoundingClientRect()
        const y = viewport.top + el.clientTop + el.clientHeight / 2
        for (let x = viewport.left + el.clientLeft + 2; x < viewport.left + el.clientWidth; x += 4) {
          let hit = document.elementFromPoint(x, y)
          if (!hit || !el.contains(hit)) continue
          while (hit !== el && !/(auto|scroll)/.test(getComputedStyle(hit).overflowY)) hit = hit.parentElement
          if (hit === el) return { x, y }
        }
        return null
      })
      assert.ok(gutter, `${width}px: no point in the chat scrolls the chat itself`)
      await page.mouse.move(gutter.x, gutter.y)
      await page.mouse.wheel(0, -100_000)
      await expect.poll(() => log.evaluate(el => el.scrollTop), { message: `${width}px: the chat scrollport should reach the start` }).toBe(0)
      await revealText(messages.first(), log, bars)
      assert.equal(await main.evaluate(el => el.scrollTop), 0, `${width}px: revealing a message moved the outer page`)
      await log.evaluate(el => { el.scrollTop = el.scrollHeight })
      const tail = await messages.last().boundingBox()
      const viewport = await log.boundingBox()
      const composer = await page.getByTestId('composer-frame').boundingBox()
      assert.ok(tail.y + tail.height <= viewport.y + viewport.height + 1 && viewport.y + viewport.height <= composer.y + 1,
        `${width}px: the composer obscures the end of the conversation`)
    } finally {
      await page.close()
    }
  }
  console.log('ok t705-sticky-overlap')
} finally {
  await browser.close()
}
