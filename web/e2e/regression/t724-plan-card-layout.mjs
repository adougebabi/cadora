// cadora: T-724 C1
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] })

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
      const section = card.getByRole('region', { name: '待拍板问题', exact: true })
      await expect(section).toBeVisible({ timeout: 15_000 })
      await card.scrollIntoViewIfNeeded({ timeout: 15_000 })
      const input = section.getByRole('textbox', { name: '回答待拍板问题' })
      await input.fill('为操作区布局回归提供答复。')
      const rewrite = card.locator('[data-plan-actions]').getByRole('button', { name: '按这个重写' })
      await expect(rewrite).toBeEnabled()
      const log = page.locator('#group-chat-scroll')
      await log.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => log.evaluate(element => element.scrollTop >= element.scrollHeight - element.clientHeight - 1)).toBe(true)
      const actionBounds = await rewrite.boundingBox()
      const composerBounds = await page.locator('.group-chat-composer').boundingBox()
      assert.ok(actionBounds && composerBounds && actionBounds.y + actionBounds.height <= composerBounds.y,
        `${width}px: 方案卡操作区不得与群聊输入区重叠`)
      assert.ok(actionBounds.x >= 0 && actionBounds.x + actionBounds.width <= width,
        `${width}px: 操作按钮应完整位于视口内`)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
