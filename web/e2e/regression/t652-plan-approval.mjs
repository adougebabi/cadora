// cadora: T-652 C1 C2 C3
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()

async function activate(action) {
  await expect(action).toBeVisible()
  await action.evaluate(element => element.click())
}

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width <= 768 })
    try {
      await page.goto(`${base}/#/p/cadora/pm`)
      const historical = page.locator('[data-message-id="cad-pm-plan-old"]')
      await expect(historical.getByText('方案 v1 已由 v2 替代')).toBeVisible()
      await expect(historical.getByRole('link', { name: '最新方案' })).toBeVisible()
      await expect(historical.getByRole('link', { name: /^确认方案/ })).toHaveCount(0)
      const current = page.locator('[data-message-id="cad-pm-plan-current"]')
      await expect(current.getByText(/v2 · 待拍板/)).toBeVisible()
      await expect(current.getByRole('link', { name: /^确认方案/ })).toHaveCount(0)
      await activate(current.getByRole('link', { name: '消息摘录后端技术方案' }))
      const section = page.locator('#technical-plan')
      await expect(section.getByText(/还有 1 个问题待拍板，1 条答复待处理/)).toBeVisible()
      await expect(section.getByRole('button', { name: '按方案开工' })).toHaveCount(0)
      await activate(section.getByRole('button', { name: '按答复完善方案' }))
      await expect(section.getByText('等待新版 v3')).toBeVisible()

      await page.evaluate(() => { location.hash = '#/p/cadora/group' })
      const group = page.locator('[data-message-id="cad-plan-ready"]')
      await expect(group.getByText(/新版排队中/)).toBeVisible()
      await expect(group.getByRole('link', { name: /^确认方案/ })).toHaveCount(0)

      const ready = page.locator('[data-message-id="cad-plan-archive"]')
      await activate(ready.getByRole('link', { name: '确认方案', exact: true }))
      await activate(section.getByRole('button', { name: '按方案开工' }))
      await expect(section.getByText(/已按这一版建了 T-\d+/)).toBeVisible()
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
