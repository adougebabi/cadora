// cadora: T-621 C3
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/cadora/pm`)
  // Thinking rows can follow the waiting reply in the PM timeline.
  const reply = page.getByRole('log').locator('li[data-message-id="cad-pm-awaiting-first-token"]')
  const bubble = reply.locator('[data-slot="message-bubble"]')
  await expect(bubble).toHaveAttribute('aria-busy', 'true')
  await expect(bubble.getByText('等待回复…', { exact: true })).toBeVisible()
  await expect(bubble.locator('[data-streaming]')).toBeHidden()
  const { width, height } = await bubble.boundingBox()
  expect(width, 'zero-token bubble width').toBeGreaterThanOrEqual(128)
  expect(height, 'zero-token bubble height').toBeGreaterThanOrEqual(40)
} finally {
  await browser.close()
}
