// VITE_DATA=mock pnpm build && node e2e/t95-relations.mjs ../artifacts/T-95
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 960 }, hasTouch: true, serviceWorkers: 'block' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(value => localStorage.setItem('theme', value), theme)
      await page.route('http://cadora.test/**', route => {
        const path = new URL(route.request().url()).pathname
        return route.fulfill({ path: join(import.meta.dirname, '../dist', path === '/' ? 'index.html' : path) })
      })
      const parent = page.locator('[data-parent-link]')
      const children = page.locator('[data-subtask-section]')
      const waiting = page.locator('[data-dependent-section]')
      // C5, U-39, U-71, A-02. Check the actual links as well as the page.
      async function capture(name, block) {
        await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0)
        await block.scrollIntoViewIfNeeded()
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        const links = page.locator('[data-parent-link], [data-subtask-section] a, [data-dependent-section] a')
        expect(await links.evaluateAll(rows => rows.every(row => {
          const box = row.getBoundingClientRect()
          return box.height >= 44 && box.left >= 0 && box.right <= innerWidth && row.scrollWidth <= row.clientWidth
        }))).toBe(true)
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${theme}.png`), animations: 'disabled' })
      }

      // C1, C4, C-19, C-12, U-34
      await page.goto('http://cadora.test/#/p/cc/task/T-28')
      const rows = children.getByRole('link')
      await expect(rows).toHaveCount(3)
      await expect(rows).toHaveText([/T-17.*码头.*无依赖.*开发中/, /T-23.*未分配.*依赖 T-22.*待开发/, /T-25.*小克.*无依赖.*已完成/])
      expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark')
      await expect(parent.or(waiting)).toHaveCount(0)
      await capture('parent', children)

      // C2, C-19
      await rows.nth(1).click()
      await expect(page).toHaveURL(/task\/T-23$/)
      await expect(parent).toContainText(/父任务.*T-28.*收藏功能上线/)
      await expect(children.or(waiting)).toHaveCount(0)
      await capture('child', parent)
      await parent.click()
      await expect(page).toHaveURL(/task\/T-28$/)
      await expect(children).toBeVisible()

      // C3, C4, U-15
      await page.goto('http://cadora.test/#/p/cc/task/T-22')
      await expect(page.getByRole('heading', { name: '有 1 个任务在等它' })).toBeVisible()
      await expect(waiting.getByRole('link')).toHaveText([/T-23.*收藏 API.*待开发/])
      await expect(parent.or(children)).toHaveCount(0)
      await capture('waiting', waiting)
      await waiting.getByRole('link').click()
      await expect(page).toHaveURL(/task\/T-23$/)
      await expect(parent).toBeVisible()
      await expect(waiting).toHaveCount(0)
      expect(errors).toEqual([])
      console.log(width, theme, 'C1–C5 OK')
      await page.close()
    }
  }
} finally {
  await browser.close()
}
