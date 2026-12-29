// cadora: T-695 C1
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 375 })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
      const panel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
      const botSummary = panel.getByRole('button', { name: /^Bot 槽位/ })
      const botDetails = page.getByRole('dialog', { name: 'Bot 槽位详情' })
      const merge = botDetails.getByRole('region', { name: '合并槽位', exact: true })
      await expect(botSummary).toHaveAttribute('aria-expanded', 'false')
      await expect(merge).toBeHidden()
      await expect(botSummary).not.toContainText(/运行中.+排队 未知/)

      await botSummary.click()
      await expect(botDetails.getByRole('listitem').filter({ hasText: '页帆 Bot' })).toBeVisible()
      await expect(merge).toBeVisible()
      const busy = merge.getByRole('row', { name: /琥珀演示节点/ })
      await expect(busy.getByRole('cell')).toHaveText(['1/1', '2'])
      const idle = merge.getByRole('row', { name: /白砂演示节点/ })
      await expect(idle.getByRole('cell')).toHaveText(['0/1', '0'])
      await page.keyboard.press('Escape')
      await expect(botDetails).toBeHidden()
      await expect(merge).toBeHidden()
    } finally {
      await page.close()
    }
  }
  console.log('ok t695-board-merge-slots')
} finally {
  await browser.close()
}
