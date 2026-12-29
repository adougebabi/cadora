import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/mist-tide/task/T-91026?mock-slot-shares=space-full`)
  const reason = page.locator('[role="status"]').filter({ hasText: '空间已用' })
  await expect(reason).toContainText('空间已用')
  await expect(reason.getByText('调整槽位', { exact: true })).toBeVisible()
  await expect(reason.getByRole('button', { name: '让本项目优先' })).toHaveCount(0)
  await page.close()
  console.log('ok t817-slot-space-full')
} finally { await browser.close() }
