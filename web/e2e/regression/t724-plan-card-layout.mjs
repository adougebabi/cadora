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
      await card.evaluate(element => element.scrollIntoView({ block: 'nearest', behavior: 'instant' }))
      const input = section.getByRole('textbox', { name: '回答待拍板问题' })
      await input.fill('1. 每页 30 条。\n  2. 保留摘录并标注来源已删除。')
      await input.evaluate(element => element.blur())
      const rewrite = card.locator('[data-plan-actions]').getByRole('button', { name: '按这个重写' })
      await expect(rewrite).toBeEnabled()
      const actionBounds = await rewrite.boundingBox()
      const composerBounds = await page.locator('.group-chat-composer').boundingBox()
      const footerBounds = await card.locator('[data-plan-actions]').boundingBox()
      assert.ok(actionBounds && composerBounds && footerBounds && footerBounds.y + footerBounds.height < composerBounds.y,
        `${width}px: 方案卡操作区不得与群聊输入区重叠`)
      assert.ok(actionBounds.x >= 0 && actionBounds.x + actionBounds.width <= width,
        `${width}px: 操作按钮应完整位于视口内`)
      const nav = page.locator('[aria-label="主导航"]')
      if (await nav.isVisible()) {
        const navBounds = await nav.boundingBox()
        assert.ok(navBounds && footerBounds.y + footerBounds.height < navBounds.y,
          `${width}px: 方案卡操作区不得与底部悬浮导航重叠`)
      }
      const jump = page.getByRole('button', { name: '回到底部', exact: true })
      if (width <= 500) {
        assert.equal(await jump.isVisible(), false, `${width}px: 填写方案答复时应隐藏回到底部按钮`)
      }
      if (await jump.isVisible()) {
        const jumpBounds = await jump.boundingBox()
        assert.ok(jumpBounds && (footerBounds.y + footerBounds.height <= jumpBounds.y ||
          jumpBounds.y + jumpBounds.height <= footerBounds.y),
        `${width}px: 方案卡操作区不得被回到底部按钮覆盖`)
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
