// cadora: T-746 C1 C2 C3 C4
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { expect } from '@playwright/test'

const base = process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173'
const evidence = process.env.CADORA_EVIDENCE_DIR
const require = createRequire(import.meta.url)
const launch = require(evidence + '/browser.cjs')
const browser = await launch()

try {
  for (const [device, width, height] of [['pc', 1440, 1000], ['mobile', 375, 844]]) {
    const page = await browser.newPage({
      viewport: { width, height }, hasTouch: device === 'mobile', reducedMotion: 'reduce',
    })
    try {
      await page.addInitScript(() => sessionStorage.setItem('cadora.sidebar.project', 'cadora'))
      await page.goto(new URL('/?space-project-runs=t746#/spaces', base).href)
      const card = name => page.locator('[data-pattern-card]').filter({
        has: page.getByText(name, { exact: true }),
      })
      const other = card('T-746 他项目满占空间')
      const mixed = card('T-746 多项目运行空间')
      const unknown = card('T-746 归属未知空间')
      const slots = space => space.getByRole('button', { name: /^Bot 槽位与合并槽位/ })
      const summary = space => space.locator('[data-space-running]')

      // Wait for the injected space and its fully occupied worker slot before testing the status.
      await expect(other).toBeVisible()
      await expect(slots(other)).toContainText('1/1')
      await expect(summary(other)).toContainText('被其他项目占用')
      await expect(summary(other)).not.toContainText(/本项目运行/)
      await expect(summary(mixed)).toContainText('本项目运行 2 项')
      await expect(summary(unknown)).toContainText('本项目运行：未知')
      await expect(summary(unknown)).not.toContainText('本项目运行 0 项')

      for (const space of [other, mixed, unknown]) {
        await expect(slots(space)).toHaveAttribute('aria-expanded', 'false')
        await expect(space.getByText('合并槽位占用', { exact: true })).toBeHidden()
        await expect(space.getByText('排队合并', { exact: true })).toBeHidden()
      }
      await expect(summary(mixed).getByRole('list', { name: '运行明细' })).toBeHidden()
      await summary(other).scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(evidence, `t746-${device}-collapsed.png`) })

      await slots(other).click()
      const slotDetails = other.locator(`[id="${await slots(other).getAttribute('aria-controls')}"]`)
      await expect(slotDetails.getByText('合并槽位占用', { exact: true })).toBeVisible()
      await expect(slotDetails.getByText('1/1', { exact: true })).toBeVisible()
      await expect(slotDetails.getByText('排队合并', { exact: true })).toBeVisible()
      await expect(slotDetails.getByText('2', { exact: true })).toBeVisible()
      await summary(other).getByRole('button', { name: '运行明细' }).click()
      const otherOwners = summary(other).getByRole('list', { name: '运行明细' }).getByText(/^所属项目/)
      await expect(otherOwners).toHaveText(['所属项目：雾汐标本馆', '所属项目：雾汐标本馆'])
      await otherOwners.last().scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(evidence, `t746-${device}-occupied.png`) })

      await summary(mixed).getByRole('button', { name: '运行明细' }).click()
      const mixedOwners = summary(mixed).getByRole('list', { name: '运行明细' }).getByText(/^所属项目/)
      await expect(mixedOwners).toHaveText(['所属项目：cadora', '所属项目：雾汐标本馆', '所属项目：cadora'])
      await mixedOwners.last().scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(evidence, `t746-${device}-project-runs.png`) })

      await summary(unknown).getByRole('button', { name: '运行明细' }).click()
      const unknownDetails = summary(unknown).getByRole('list', { name: '运行明细' })
      await expect(unknownDetails.getByText('所属项目：未知')).toBeVisible()
      await expect(unknownDetails.getByRole('link')).toHaveCount(0)
    } finally {
      await page.close()
    }
  }
  console.log('ok t746-space-project-runs')
} finally {
  await browser.close()
}
