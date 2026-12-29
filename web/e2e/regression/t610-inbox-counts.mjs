// cadora: T-610 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const filters = page.getByRole('group', { name: '筛选收件箱' })
  const groups = page.locator('.inbox-content > .inbox-group')
  const cards = groups.locator('.inbox-card')
  const all = filters.getByRole('button', { name: /^全部 \(/ })
  const notice = filters.getByRole('button', { name: /^其他通知 \(/ })
  const handled = filters.getByRole('button', { name: /^已处理 \(/ })
  const count = async button => Number((await button.innerText()).match(/\((\d+)\)/)[1])

  await page.goto(`${base}/#/inbox`)
  await expect(cards.first()).toBeVisible()
  const allCount = await count(all)
  const handledCount = await count(handled)
  assert.ok(handledCount > 0)
  await expect(all).toContainText('含已处理')
  await expect(all).toHaveAttribute('aria-description', `全部条目包含 ${handledCount} 条已处理事项`)
  await expect(cards).toHaveCount(allCount)

  let groupTotal = 0
  for (const [label, heading] of [
    ['需你拍板', '需你拍板 / 确认'],
    ['异常与卡住', '异常与卡住'],
    ['其他通知', '其他通知'],
    ['已处理', '已处理'],
  ]) {
    const button = filters.getByRole('button', { name: new RegExp(`^${label} \\(`) })
    const groupCount = await count(button)
    assert.ok(groupCount > 0, label)
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(groups).toHaveCount(1)
    await expect(groups.getByRole('heading', { level: 2 })).toHaveText(`${heading} (${groupCount})`)
    await expect(cards).toHaveCount(groupCount)
    groupTotal += groupCount
  }
  assert.equal(groupTotal, allCount)

  const noticeCount = await count(notice)
  await notice.click()
  const offline = cards.filter({ hasText: '灰岩演示节点已离线两天' })
  // The update must reach history even when leaving the source filter immediately.
  const dismiss = offline.getByRole('button', { name: '知道了' })
  await page.evaluate(({ action, history }) => {
    action.click()
    history.click()
  }, { action: await dismiss.elementHandle(), history: await handled.elementHandle() })
  await expect(notice).toHaveText(`其他通知 (${noticeCount - 1})`)
  await expect(handled).toHaveAttribute('aria-pressed', 'true')
  await expect(handled).toHaveText(`已处理 (${handledCount + 1})`)
  await expect(cards).toHaveCount(handledCount + 1)
  await expect(offline).toBeVisible()
  await all.click()
  await expect(all).toHaveAttribute('aria-description', `全部条目包含 ${handledCount + 1} 条已处理事项`)
  await expect(cards).toHaveCount(allCount)

  await page.goto(`${base}/?inbox=empty#/inbox`)
  await expect(all).toHaveText(/^全部 \(0\)/)
  await expect(page.getByText('收件箱为空', { exact: true })).toBeVisible()
  await expect(groups).toHaveCount(0)
  await expect(page.locator('.inbox-page')).not.toContainText('未知')
  for (const button of await filters.getByRole('button').all()) assert.equal(await count(button), 0)
  await expect(all).toHaveAttribute('aria-description', '全部条目包含 0 条已处理事项')
  console.log('ok t610-inbox-counts')
} finally {
  await browser.close()
}
