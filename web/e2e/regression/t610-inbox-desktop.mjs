// cadora: T-610 C7
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    await page.goto(`${base}/#/inbox`)
    const filters = page.getByRole('group', { name: '筛选收件箱' })
    const card = page.locator('.inbox-card').first()
    const header = page.getByTestId('inbox-bar')
    await expect(card).toBeVisible()
    // T-614 C6 gives PC the same filter set as phones and a non-empty 已处理 group in the demo data.
    assert.deepEqual((await filters.getByRole('button').allTextContents()).map(text => text.replace(/ \(\d+\)$/, '')),
      ['全部', '需你拍板', '异常与卡住', '其他通知', '已处理'])
    assert.deepEqual((await page.locator('.inbox-group h2').allTextContents()).map(text => text.replace(/\s*\(\d+\)$/, '')),
      ['需你拍板 / 确认', '异常与卡住', '其他通知', '已处理'])
    await expect(page.getByTestId('inbox-notices').getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    await expect(header.getByRole('button', { name: '全部标为已读' })).toBeVisible()
    await expect(header.getByText('跨项目待你决策、验收与处理的事项')).toBeVisible()
    // T-613 C5 moved the PC PageHeader of the three tab pages to the h-14 step.
    assert.equal((await header.boundingBox()).height, 56)
    await expect(card.locator('.inbox-card-meta')).toBeVisible()
    await expect(card.locator(':scope > .inbox-card-title-row > .inbox-card-title')).toBeVisible()
    await expect(card.locator('.inbox-card-heading')).toHaveCount(0)
    await expect(card.locator('.inbox-card-actions')).toHaveCSS('justify-content', 'flex-end')
    const surface = await card.evaluate(element => {
      const probe = document.createElement('span')
      probe.style.cssText = 'background:var(--ui-surface-2); border-radius:var(--ui-radius-card)'
      element.append(probe)
      const styles = [element, probe].map(node => {
        const style = getComputedStyle(node)
        return [style.backgroundColor, style.borderRadius]
      })
      probe.remove()
      return styles
    })
    assert.deepEqual(...surface)
    await page.close()
  }
  console.log('ok t610-inbox-desktop')
} finally {
  await browser.close()
}
