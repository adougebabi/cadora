// VITE_DATA=mock pnpm build && node e2e/t89-spaces.mjs ../artifacts/T-89
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  for (const width of [375, 768, 1440]) {
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 960 })
      await page.emulateMedia({ colorScheme: theme })
      const visit = async path => {
        await page.goto(`http://cadora.test/?view=${width}-${theme}-${path}#/${path}`)
        await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
      }
      const shot = async name => {
        await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${theme}.png`), timeout: 90000 })
      }
      await visit('spaces')
      const card = page.locator('article').filter({ hasText: 'VPS-A' })
      const remove = card.getByRole('button', { name: '删除空间' })
      // C1, C2, C4 — C-01, U-39, A-01
      await expect(remove).toHaveAttribute('data-pattern-action', 'destructive')
      await expect(card.getByText('2 个空闲')).toHaveCount(1)
      const invite = page.getByRole('button', { name: '生成接入命令' })
      await expect(invite).toHaveAttribute('data-pattern-action', 'primary')
      await shot('spaces')
      await remove.click()
      const confirm = card.getByRole('button', { name: '确认删除' })
      const cancel = card.getByRole('button', { name: '取消' })
      await expect(confirm).toBeVisible()
      await expect(card.getByText('删除空间「VPS-A」？')).toBeVisible()
      const confirmHeight = await confirm.evaluate(el => el.getBoundingClientRect().height)
      expect(await cancel.evaluate(el => el.getBoundingClientRect().height)).toBe(confirmHeight)
      await shot('confirm')
      await cancel.click()
      await expect(remove).toBeFocused()
      await remove.click()
      await confirm.click()
      await expect(card).toHaveCount(0)
      await expect(page.locator('[data-remove-space]').first()).toBeFocused()
      // Check the primary action in the empty state and focus after the last deletion.
      for (const name of ['VPS-B', 'Mac']) {
        const other = page.locator('article').filter({ hasText: name })
        await other.getByRole('button', { name: '删除空间' }).click()
        await other.getByRole('button', { name: '确认删除' }).click()
        await expect(other).toHaveCount(0)
      }
      await expect(invite).toBeFocused()
      await expect(invite).toHaveAttribute('data-pattern-action', 'primary')
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await shot('invite')
      await invite.click()
      await expect(page.getByText(/--invite inv_demo/).first()).toBeVisible()
      await page.setViewportSize({ width, height: 2040 })
      await visit('p/cc/settings')
      const design = page.getByRole('radiogroup', { name: '设计方式' })
      await expect(design.locator('label').filter({ has: page.locator('[aria-checked="true"]') })).toHaveClass(/ring-inset/)
      await shot('settings')
      // C3, C5 — U-33, U-34, C-14
      await page.setViewportSize({ width, height: 960 })
      await visit('p/cadora/task/T-70')
      const link = page.getByRole('link', { name: '截图见这里' })
      await expect(link).toHaveAttribute('href', 'https://example.com/board.png')
      await expect(link).toHaveCSS('text-decoration-line', 'underline')
      expect(await link.evaluate(el => getComputedStyle(el).color !== getComputedStyle(el.parentElement).color)).toBe(true)
      await expect(link.locator('xpath=ancestor::p/parent::div')).toHaveCSS('border-top-width', '1px')
      await shot('design')
      expect(errors).toEqual([])
      console.log(width, theme, 'OK')
    }
  }
} finally {
  await browser.close()
}
