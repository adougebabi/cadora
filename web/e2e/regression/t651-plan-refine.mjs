// cadora: T-651 C1 C2
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

// With no preview URL, serve the mock build through Playwright like the layout tests.
const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await chromium.launch()

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 960 }, hasTouch: width === 375, serviceWorkers: 'block' })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/#/p/cadora/task/T-60`)
      const section = page.locator('#technical-plan')
      const refine = section.getByRole('button', { name: '按答复完善方案', exact: true })
      await expect(refine).toBeVisible({ timeout: 15_000 })
      // C1: one answer saved earlier is enough; send-back stays available and approval waits for refinement.
      await expect(refine).toBeEnabled()
      await expect(section.getByRole('button', { name: '退回修改', exact: true })).toBeEnabled()
      await expect(section.getByRole('button', { name: '按方案开工', exact: true })).toHaveCount(0)

      // Clearing the only answer leaves nothing to refine with.
      await section.getByRole('button', { name: '上一题', exact: true }).click({ timeout: 5_000 })
      const q1 = section.locator('[data-plan-question="1"]')
      await q1.getByRole('button', { name: /^清除所选/ }).click()
      await expect(refine).toBeDisabled()
      // Typed but not saved still counts.
      await section.getByRole('button', { name: '下一题', exact: true }).click({ timeout: 5_000 })
      await section.locator('[data-plan-question="2"] textarea').fill('保留摘录，标注来源已删除')
      await expect(refine).toBeEnabled()

      await refine.click()
      // C2: the page waits for the next version and keeps the per-question answers.
      const status = section.locator('#plan-rewriting')
      await expect(status).toContainText('等待新版 v3')
      await expect(section.getByText('答复：保留摘录，标注来源已删除', { exact: true })).toBeVisible()
      await expect(refine).toHaveCount(0)
      assert.equal(await section.locator('[data-pattern-action-row]').count(), 0)

      // Same page session (the mock keeps state in memory): the group shows the person's own request.
      await page.evaluate(() => { location.hash = '#/p/cadora/group' })
      await expect(page.getByText('我回答了方案 v2 的 1 / 2 个问题，请按答复完善方案').last()).toBeVisible({ timeout: 15_000 })

      // A plan without questions offers only the ordinary send-back.
      await page.goto(`${base}/#/p/cadora/task/T-61`)
      await expect(page.getByRole('button', { name: '退回修改', exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: '按答复完善方案', exact: true })).toHaveCount(0)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
