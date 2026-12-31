// cadora: T-610 C2
// The counts on the inbox tabs match what each tab lists, and handling an item moves it from 待处理 to 已处理 at once.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const filters = page.getByRole('tablist', { name: '筛选收件箱' })
  const tab = name => filters.getByRole('tab', { name: new RegExp(`^${name} \\d+$`) })
  const [pending, handled, all] = ['待处理', '已处理', '全部'].map(tab)
  const count = async locator => Number((await locator.innerText()).match(/(\d+)\s*$/)[1])
  const groups = page.locator('.inbox-content > .inbox-group')
  const history = page.getByTestId('inbox-handled')
  const entries = groups.locator('article')

  await page.goto(`${base}/#/inbox`)
  await expect(entries.first()).toBeVisible()
  const pendingCount = await count(pending)
  const handledCount = await count(handled)
  const allCount = await count(all)
  assert.ok(pendingCount > 0 && handledCount > 0)
  assert.equal(allCount, pendingCount + handledCount)

  await expect(pending).toHaveAttribute('aria-selected', 'true')
  await expect(history).toHaveCount(0)
  await expect(entries).toHaveCount(pendingCount)
  let groupTotal = 0
  for (const group of await groups.all()) {
    const groupCount = await count(group.locator('h2'))
    assert.ok(groupCount > 0)
    await expect(group.locator('article')).toHaveCount(groupCount)
    groupTotal += groupCount
  }
  assert.equal(groupTotal, pendingCount)

  await handled.click()
  await expect(handled).toHaveAttribute('aria-selected', 'true')
  await expect(groups).toHaveCount(1)
  await expect(history.locator('li')).toHaveCount(handledCount)
  await all.click()
  await expect(all).toHaveAttribute('aria-selected', 'true')
  await expect(entries).toHaveCount(pendingCount)
  await expect(history).toBeVisible()

  await pending.click()
  await entries.filter({ hasText: '灰岩演示节点已离线两天' }).locator('.inbox-card-select').click()
  const sheet = page.locator('.inbox-sheet')
  await sheet.getByRole('button', { name: '知道了' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(entries.filter({ hasText: '灰岩演示节点已离线两天' })).toHaveCount(0)
  await expect(pending).toHaveAccessibleName(`待处理 ${pendingCount - 1}`)
  await expect(handled).toHaveAccessibleName(`已处理 ${handledCount + 1}`)
  await expect(all).toHaveAccessibleName(`全部 ${allCount}`)
  await handled.click()
  await expect(history.locator('li')).toHaveCount(handledCount + 1)
  await expect(history).toContainText('灰岩演示节点已离线两天')

  await page.goto(`${base}/?inbox=empty#/inbox`)
  await expect(page.getByText('收件箱为空', { exact: true })).toBeVisible()
  await expect(groups).toHaveCount(0)
  await expect(page.locator('.inbox-page')).not.toContainText('未知')
  for (const locator of [pending, handled, all]) assert.equal(await count(locator), 0)
  console.log('ok t610-inbox-counts')
} finally {
  await browser.close()
}
