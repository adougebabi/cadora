// From web/ after VITE_DATA=mock vite build
import { chromium, expect } from '@playwright/test'
import path from 'node:path'

const browser = await chromium.launch()
try {
  for (const width of [375, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.route('http://localhost/**', route => {
      const file = new URL(route.request().url()).pathname.slice(1) || 'index.html'
      return route.fulfill({ path: path.join('dist', file) })
    })
    await page.goto('http://localhost/#/p/cadora/task/T-193')
    const commit = page.locator('[data-task-commit]')
    await expect(commit).toHaveText('39ef058d')
    await expect(commit).toHaveAttribute('title', '39ef058def3d6bf77ad38948cd3328e7b45b45dc')
    await expect(page.locator('[data-push-status="pushed"]')).toHaveText('已推送')
    await expect(page.getByText('未记录', { exact: true })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await commit.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await expect(commit).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: `../artifacts/T-234/commit-${width}.png` })
    await page.close()
  }
} finally {
  await browser.close()
}
