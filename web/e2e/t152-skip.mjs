// VITE_DATA=mock pnpm build && node e2e/t152-skip.mjs ../artifacts/T-152
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'

const launch = () => chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [] })
let browser
try {
  for (const width of [375, 768, 1280]) {
    for (const card of [false, true]) {
      browser = await launch()
      const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
      await page.route('http://cadora.test/**', route => {
        const path = new URL(route.request().url()).pathname
        return route.fulfill({ path: join(process.env.DIST || 'dist', path === '/' ? 'index.html' : path) })
      })
      const open = path => page.goto('http://cadora.test/#/p/cc/' + path)
      const shot = async name => {
        await page.waitForTimeout(350)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        if (process.argv[2] && width <= 768) await page.screenshot({ path: join(process.argv[2], name + '-' + width + '.png') })
      }
      const menu = page.getByRole('button', { name: '更多操作', exact: true })
      await open(card ? 'pm' : 'task/T-16')
      if (!card) await menu.evaluate(el => el.click())
      const skip = page.getByText(card ? '跳过这一步' : '跳过此步', { exact: true })
      await expect(skip).toBeVisible()
      await skip.scrollIntoViewIfNeeded()
      await shot(card ? 'card' : 'menu') // C-01, C-03, C-20
      await skip.evaluate(el => el.click())
      await expect(page.locator('[data-sonner-toast]')).toContainText('已跳过验收，等待你合并')
      if (card) await open('task/T-16')
      await expect(page.getByText(card ? '你 · 决策卡片' : '你 · 详情菜单')).toHaveCount(2)
      await shot(card ? 'decision-result' : 'result')
      await menu.evaluate(el => el.click())
      await expect(page.getByText('重试', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('跳过此步', { exact: true })).toHaveCount(0)
      await browser.close()
      browser = undefined
    }
  }
} finally {
  await browser?.close()
}
