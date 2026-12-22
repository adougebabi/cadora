// cadora: T-693 C1
// cadora: T-693 C3
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  for (const path of ['/#/p/cadora/group', '/#/p/cadora/pm']) {
    await page.goto(`${base}${path}`)
    const log = page.getByRole('log')
    await expect(log.locator('[data-message-id]')).not.toHaveCount(0)
    const liveId = path.endsWith('/group') ? 'cad-g-progress' : 'cad-progress'
    const liveRow = log.locator(`li[data-message-id="${liveId}"]`)
    await expect(liveRow.getByTestId('thinking-line')).toBeVisible()
    await expect(log.locator('li[data-message-id]').last()).toHaveAttribute('data-message-id', liveId)
    await expect(liveRow.locator('details, summary')).toHaveCount(0)

    const completedId = path.endsWith('/group') ? 'cad-g-progress-done' : 'cad-progress-done'
    await expect(log.locator(`li[data-message-id="${completedId}"]`)).toHaveCount(0)
  }
} finally {
  await browser.close()
}
