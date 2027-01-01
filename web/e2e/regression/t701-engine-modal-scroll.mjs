// cadora: T-702 C3
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

for (const [width, height] of [[390, 700], [1280, 720]]) {
  test('C3 添加 API 引擎弹窗可滚到底且操作区始终可见 · ' + width, async () => {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width < 768,
      hasTouch: width < 768,
      reducedMotion: 'reduce',
    })
    try {
      await page.goto(base + '/#/settings?section=engines')
      await page.getByRole('button', { name: '添加引擎', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '添加引擎' })
      const body = dialog.locator('.form-popup-body')
      const prices = dialog.getByRole('group', { name: /单价/ })
      const save = dialog.getByRole('button', { name: '保存', exact: true })
      await expect(body).toHaveCSS('overflow-y', 'auto')
      await expect(save).toBeInViewport({ ratio: 1 })

      const bounds = await dialog.boundingBox()
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height, '弹窗的上边缘和下边缘均在视口内')
      const scroll = await body.evaluate(element => {
        element.scrollTop = 0
        const start = element.scrollTop
        element.scrollTop = element.scrollHeight
        return { start, end: element.scrollTop, max: element.scrollHeight - element.clientHeight }
      })
      assert.ok(scroll.max > 0 && scroll.end > scroll.start, '表单内容本身可滚动')
      assert.ok(Math.abs(scroll.max - scroll.end) <= 1, '已滚动至内容底部')
      // Sub-pixel rounding at the end of the scroll can hide a fraction of a pixel; the boxes below are compared to 1px.
      await expect(prices).toBeInViewport({ ratio: 0.99 })

      const [bodyBox, priceBox, saveBox] = await Promise.all([body.boundingBox(), prices.boundingBox(), save.boundingBox()])
      assert.ok(priceBox.y >= bodyBox.y && priceBox.y + priceBox.height <= bodyBox.y + bodyBox.height + 1,
        '底部字段和说明完整位于滚动区内')
      assert.ok(saveBox.y >= bodyBox.y + bodyBox.height, '提交操作固定在表单滚动区外')
      await prices.getByLabel('输出').fill('0.25')
      await expect(prices.getByLabel('输出')).toHaveValue('0.25')
    } finally {
      await page.close()
    }
  })
}
