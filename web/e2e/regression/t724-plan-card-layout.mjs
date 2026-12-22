// cadora: T-724 C1
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await chromium.launch()

try {
  for (const width of [375, 390, 500, 768, 1280, 1440]) {
    const height = width < 800 ? 812 : 960
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, serviceWorkers: 'block' })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/#/p/cadora/group`)
      const card = page.locator('[data-message-id="cad-plan-ready"] article')
      const footer = card.locator('[data-plan-actions]')
      await expect(footer).toBeVisible({ timeout: 15_000 })
      await footer.scrollIntoViewIfNeeded()
      const footerRect = await footer.boundingBox()
      const footerBox = footerRect && { ...footerRect, bottom: footerRect.y + footerRect.height, right: footerRect.x + footerRect.width }
      const composerBox = await page.locator('.group-chat-composer').boundingBox()
      assert.ok(footerBox && composerBox && footerBox.bottom <= composerBox.y + 1,
        `${width}px: 方案卡操作区不得与群聊输入区重叠`)
      const nav = page.locator('[aria-label="主导航"]')
      if (width <= 768 && await nav.isVisible()) {
        const navBox = await nav.boundingBox()
        assert.ok(navBox && footerBox.bottom <= navBox.y + 1,
          `${width}px: 方案卡操作区不得与底部悬浮导航重叠`)
      }
      const actionButtons = footer.locator('a, button')
      const boxes = await actionButtons.evaluateAll(items => items.map(item => {
        const rect = item.getBoundingClientRect()
        return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, height: rect.height }
      }))
      assert.ok(boxes.length > 0, `${width}px: 方案卡应显示操作按钮`)
      assert.ok(boxes.every(box => box.x >= 0 && box.right <= width), `${width}px: 操作按钮应完整位于视口内`)
      if (width <= 768) {
        assert.ok(boxes.every(box => box.bottom <= composerBox.y + 1), `${width}px: 操作按钮应位于输入区上方`)
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
