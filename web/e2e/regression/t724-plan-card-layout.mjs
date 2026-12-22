// cadora: T-724 C1 C3
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const evidenceDir = process.env.CADORA_EVIDENCE_DIR || process.env.PLAN_CARD_SCREENSHOT_DIR
const browser = await chromium.launch()

try {
  for (const width of [375, 390, 500, 768, 1280, 1440]) {
    const height = width < 800 ? 900 : 960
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
      await card.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
      await expect.poll(async () => {
        const box = await footer.boundingBox()
        const composer = await page.locator('.group-chat-composer').boundingBox()
        return !!box && !!composer && box.y + box.height <= composer.y + 1
      }).toBe(true)
      const buttons = footer.locator('a, button')
      const rows = await buttons.evaluateAll(items => items.map(item => {
        const box = item.getBoundingClientRect()
        return { top: Math.round(box.top), bottom: Math.round(box.bottom), left: Math.round(box.left), right: Math.round(box.right) }
      }))
      assert.ok(rows.length > 0, `${width}px: 方案卡应有操作按钮`)
      assert.ok(rows.every(box => box.left >= 0 && box.right <= width), `${width}px: 操作按钮应完整位于视口内`)
      if (evidenceDir && [390, 500, 768, 1280, 1440].includes(width)) {
        await mkdir(evidenceDir, { recursive: true })
        await page.screenshot({ path: join(evidenceDir, `t724-plan-card-${width}.png`), fullPage: false })
      }
      if (evidenceDir && width === 375) {
        await mkdir(evidenceDir, { recursive: true })
        await page.screenshot({ path: join(evidenceDir, 't724-plan-card-actions-mobile.png'), fullPage: false })
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
