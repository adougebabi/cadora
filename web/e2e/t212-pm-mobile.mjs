// VITE_DATA=mock vite build && node e2e/t212-pm-mobile.mjs /path/to/3-I-30.png
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const out = '../artifacts/T-212'
const origin = 'http://cadora.test'
const reference = await readFile(process.argv[2], 'base64')
const browser = await chromium.launch()
try {
  await mkdir(out, { recursive: true })
  const page = await browser.newPage({ serviceWorkers: 'block', hasTouch: true })
  await page.route(origin + '/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(resolve('dist'), path === '/' ? 'index.html' : path) })
  })
  for (const [width, height] of [[375, 812], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.goto(origin + '/#/p/cadora/pm')
    const bar = page.getByTestId('pm-bar')
    await expect(bar.getByRole('link', { name: '返回' })).toBeVisible()
    await expect(bar.getByRole('link', { name: '项目设置' })).toBeVisible()
    await expect(page.locator('header .lucide-menu, header .lucide-panel-left, [data-testid=pm-bar] button')).toHaveCount(0)
    await expect(bar.getByRole('link')).toHaveCount(2)
    const log = page.getByRole('log')
    const bubble = log.locator('[data-slot="message-bubble"]').filter({ hasText: '我查了另外两项任务' })
    await expect(bubble).toBeVisible()
    await expect(bubble).toHaveCSS('border-top-width', '0px')
    await expect(log.getByText('展开详情')).toHaveCount(0)
    await expect(log.getByText(/正在执行/).first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const shot = await page.screenshot({ path: join(out, `pm-${width}.png`), animations: 'disabled' })
    if (width === 390) {
      const compare = await browser.newPage({ viewport: { width: 800, height } })
      // I-30 is 2720×1530. Crop the middle phone screen inside its bezel.
      await compare.setContent(`<body style="margin:0;display:flex;gap:20px">
        <div style="width:390px;overflow:hidden"><img style="width:1872px;transform:translate(-741px,-102px)" src="data:image/png;base64,${reference}"></div>
        <img width="390" height="844" src="data:image/png;base64,${shot.toString('base64')}">`)
      await compare.screenshot({ path: join(out, 'pm-compare.png') })
    }
    await bar.getByRole('link', { name: '返回' }).click()
    await expect(bar).toHaveCount(0)
  }
} finally {
  await browser.close()
}
