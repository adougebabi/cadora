// C3, C-12, C-20. Run against VITE_DATA=mock with node e2e/pm-escalation.mjs <base-url> <out-dir>.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/pm`)
    const card = page.locator('article').filter({ hasText: 'T-50 接下来怎么安排' })
    await card.getByText('已解决', { exact: true }).waitFor()
    assert.equal(await card.getByText('先暂停这项任务').count(), 0)
    await page.getByText(/我确认队列恢复了/).waitFor()
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `${out}/pm-${width}.png` })
    await page.close()
  }
} finally {
  await browser.close()
}
