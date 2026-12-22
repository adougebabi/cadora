// cadora: T-713 C14 C15 C16
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { motionServer } from './motion-server.mjs'

const server = await motionServer()
const { base } = server
const browser = await chromium.launch()

try {
  for (const width of [1280, 375]) {
    for (const scenario of ['success', 'error', 'conflict']) {
      const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' })
      await page.goto(`${base}/?motion-read=${scenario}#/inbox`)
      const markRead = page.getByRole('button', { name: /全部(标为)?已读/ })
      const unread = page.locator('main .inbox-card[data-read=false]')
      await expect(markRead).toBeEnabled()
      const titles = () => unread.locator('h3').allTextContents()
      const before = await titles()
      assert.ok(before.length > 1)
      await markRead.click()
      await expect(markRead).toHaveAttribute('aria-busy', 'true')
      await expect(unread).toHaveCount(0)
      await expect(markRead).toHaveAttribute('aria-busy', 'false')
      if (scenario === 'success') {
        await expect(unread).toHaveCount(0)
        await expect(markRead).toBeDisabled()
      } else if (scenario === 'error') {
        await expect(page.getByText('标为已读没有成功，请稍后再试', { exact: true })).toBeVisible()
        assert.deepEqual(await titles(), before)
        await expect(markRead).toBeEnabled()
      } else {
        await expect(page.getByText('已读状态已变化，已同步最新结果', { exact: true })).toBeVisible()
        await expect(unread).toHaveCount(before.length - 1)
        const after = await titles()
        assert.deepEqual(after, before.filter(title => after.includes(title)))
        await expect(markRead).toBeEnabled()
      }
      await page.close()
    }
  }
  console.log('ok motion-optimistic')
} finally {
  await browser.close()
  await server.close()
}
