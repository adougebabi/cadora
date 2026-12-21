// cadora: T-652 C1 C2 C3
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await chromium.launch()

async function activate(action) {
  await expect(action).toBeVisible()
  await action.evaluate(element => element.click())
}

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width <= 768 })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/#/p/cadora/pm`)
      const historical = page.locator('[data-message-id="cad-pm-plan-old"]')
      await expect(historical.getByRole('link', { name: '查看最新方案' })).toBeVisible()
      await expect(historical.getByRole('button', { name: '按方案开工' })).toHaveCount(0)
      const current = page.locator('[data-message-id="cad-pm-plan-current"]')
      await expect(current.getByText('待拍板', { exact: true })).toBeVisible()
      const refine = current.getByRole('link', { name: '按答复完善方案' })
      await expect(refine).toBeVisible()
      await expect(current.getByRole('link', { name: '确认方案并开任务' })).toHaveCount(0)
      await activate(refine)
      const section = page.locator('#technical-plan')
      await expect(section.getByText(/还有 1 个问题待拍板，1 条答复待处理/)).toBeVisible()
      await expect(section.getByRole('button', { name: '按方案开工' })).toHaveCount(0)
      await activate(section.getByRole('button', { name: '按答复完善方案' }))
      await expect(section.getByText('等待新版 v3')).toBeVisible()

      await page.evaluate(() => { location.hash = '#/p/cadora/group' })
      const group = page.locator('[data-message-id="cad-plan-ready"]')
      await expect(group.getByText(/排队等写新版/)).toBeVisible()
      await expect(group.getByRole('link', { name: '确认方案并开任务' })).toHaveCount(0)

      const ready = page.locator('[data-message-id="cad-plan-archive"]')
      await activate(ready.getByRole('link', { name: '确认方案并开任务' }))
      await activate(section.getByRole('button', { name: '按方案开工' }))
      await expect(section.getByText(/已按这一版建了 T-\d+/)).toBeVisible()
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
