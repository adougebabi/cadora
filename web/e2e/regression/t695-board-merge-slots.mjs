// cadora: T-695 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
      const panel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
      const botSummary = panel.getByRole('button', { name: /^Bot 槽位/ })
      const merge = page.getByRole('group', { name: '合并槽位', exact: true })
      await expect(merge).toBeVisible()

      const busy = merge.locator(':scope > div').filter({ hasText: '琥珀演示节点' })
      await expect(busy).toContainText(/占用\s*1\/1/)
      await expect(busy).toContainText('排队合并 2')
      const idle = merge.locator(':scope > div').filter({ hasText: '白砂演示节点' })
      await expect(idle).toContainText(/占用\s*0\/1/)
      await expect(idle).toContainText('排队合并 0')
      await expect(panel.getByText('合并槽位', { exact: true })).toHaveCount(0)
      const botBox = await panel.boundingBox()
      const mergeBox = await merge.boundingBox()
      assert.ok(mergeBox.y >= botBox.y + botBox.height, `${width}px 合并槽位应排在 Bot 摘要下方`)

      await botSummary.click()
      const botDetails = page.getByRole('dialog', { name: 'Bot 槽位详情' })
      await expect(botDetails.getByRole('listitem').filter({ hasText: '页帆 Bot' })).toBeVisible()
      await expect(botDetails).not.toContainText('合并槽位')
      await page.keyboard.press('Escape')
      await expect(botDetails).toBeHidden()
      await expect(merge).toBeVisible()
    } finally {
      await page.close()
    }
  }
  console.log('ok t695-board-merge-slots')
} finally {
  await browser.close()
}
