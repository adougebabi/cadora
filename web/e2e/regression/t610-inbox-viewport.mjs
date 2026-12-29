// cadora: T-610 C8
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  for (const width of [390, 500, 768, 1280, 1440]) {
    const height = width < 768 ? 844 : 1000
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 768, reducedMotion: 'reduce' })
    await page.goto(`${base}/#/inbox`)
    const top = page.locator('.inbox-top')
    const cards = page.locator('.inbox-card')
    const filters = page.getByRole('group', { name: '筛选收件箱' })
    await expect(top).toBeInViewport({ ratio: 1 })
    await expect(filters).toBeInViewport({ ratio: 1 })
    await expect(filters.getByRole('button', { name: /^全部 \(\d+\)/ })).toBeInViewport({ ratio: 1 })
    for (const card of [cards.nth(0), cards.nth(1)]) {
      await expect(card).toBeInViewport({ ratio: 1 })
      const box = await card.boundingBox()
      const header = await top.boundingBox()
      assert.ok(box.y >= header.y + header.height, `${width}: card is below the filters`)
    }
    assert.ok(await page.locator('main').evaluate(main => main.scrollWidth <= main.clientWidth),
      `${width}: content fits within the viewport`)
    await page.close()
  }
  console.log('ok t610-inbox-viewport')
} finally {
  await browser.close()
}
