// VITE_DATA=mock vite build && node e2e/t261-pm-header.mjs
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const origin = 'http://cadora.test'
  await page.route(origin + '/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join('dist', path === '/' ? 'index.html' : path) })
  })
  const bar = page.getByTestId('pm-bar')
  const status = bar.getByTestId('pm-bar-status')
  await page.goto(origin + '/#/p/cadora/pm')
  for (const [width, height] of [[375, 812], [768, 1024]]) {
    await page.setViewportSize({ width, height })
    await expect(bar.getByRole('heading')).toHaveText('PM 直连')
    await expect(bar.locator('.lucide-crown')).toBeVisible()
    await expect(status).toHaveText(/PM 智能体\s*·\s*今日 \$0\.03\s*·\s*在线/)
    const log = page.getByRole('log')
    await expect(log.locator('.avatar-crown').first()).toBeVisible()
    const heads = log.getByText('· 需求统筹').locator('..')
    await expect(heads.first()).toBeVisible()
    for (const head of await heads.all()) {
      await expect(head.getByText('PM Bot', { exact: true })).toHaveCount(1)
      await expect(head.getByText(/需求统筹/)).toHaveCount(1)
      await expect(head.getByText('PM', { exact: true })).toHaveCount(0)
    }
    await expect(page.getByPlaceholder('问 cadora · PM…')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: `../artifacts/T-261/pm-${width}.png`, animations: 'disabled' })
  }
  await page.goto(origin + '/#/p/cc/pm')
  await expect(status).toContainText('今日 $0.82')
  await expect(page.getByRole('log').getByText('小澄 PM').first()).toBeVisible()
} finally {
  await browser.close()
}
