// cadora: T-651 C1 C2
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

// With no preview URL, serve the mock build through Playwright like the layout tests.
const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const browser = await chromium.launch()

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 960 }, hasTouch: width === 375, serviceWorkers: 'block' })
    const step = waitDiagnostics(page)
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await step(`${base}/#/p/cadora/task/T-60`, url => page.goto(url))
      const section = page.locator('#technical-plan')
      const refine = section.getByRole('button', { name: '按答复完善方案', exact: true })
      await step(refine, button => expect(button).toBeVisible({ timeout: 15_000 }))
      // C1: one answer saved earlier is enough; send-back stays available and approval waits for refinement.
      await step(refine, button => expect(button).toBeEnabled())
      await step(section.getByRole('button', { name: '退回修改', exact: true }), button => expect(button).toBeEnabled())
      await step(section.getByRole('button', { name: '按方案开工', exact: true }), button => expect(button).toHaveCount(0))

      // Clearing the only answer leaves nothing to refine with.
      await step(section.getByRole('button', { name: '上一题', exact: true }), button => button.click({ timeout: 5_000 }))
      const q1 = section.locator('[data-plan-question="1"]')
      await step(q1.getByRole('button', { name: /^清除所选/ }), button => button.click())
      await step(refine, button => expect(button).toBeDisabled())
      // Typed but not saved still counts.
      await step(section.getByRole('button', { name: '下一题', exact: true }), button => button.click({ timeout: 5_000 }))
      await step(section.locator('[data-plan-question="2"] textarea'), field => field.fill('保留摘录，标注来源已删除'))
      await step(refine, button => expect(button).toBeEnabled())

      await step(refine, button => button.click())
      // C2: the page waits for the next version and keeps the per-question answers.
      const status = section.locator('#plan-rewriting')
      await step(status, target => expect(target).toContainText('等待新版 v3'))
      await step(section.getByText('答复：保留摘录，标注来源已删除', { exact: true }), answer => expect(answer).toBeVisible())
      await step(refine, button => expect(button).toHaveCount(0))
      assert.equal(await section.locator('[data-pattern-action-row]').count(), 0)

      // Same page session (the mock keeps state in memory): the group shows the person's own request.
      await page.evaluate(() => { location.hash = '#/p/cadora/group' })
      const receipt = page.getByText('我回答了方案 v2 的 1 / 2 个问题，请按答复完善方案').last()
      await step(receipt, target => expect(target).toBeVisible({ timeout: 15_000 }))

      // A plan without questions offers only the ordinary send-back.
      await step(`${base}/#/p/cadora/task/T-61`, url => page.goto(url))
      await step(page.getByRole('button', { name: '退回修改', exact: true }), button => expect(button).toBeVisible({ timeout: 15_000 }))
      await step(page.getByRole('button', { name: '按答复完善方案', exact: true }), button => expect(button).toHaveCount(0))
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
