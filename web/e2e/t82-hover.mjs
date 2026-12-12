// VITE_DATA=mock pnpm build && node e2e/t82-hover.mjs ../artifacts/T-82
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
const style = (locator, prop) => locator.evaluate((el, key) => getComputedStyle(el)[key], prop)
for (const width of [375, 768, 1440]) {
  for (const theme of ['light', 'dark']) {
    const browser = await chromium.launch({
      args: process.env.CADORA_SINGLE_PROCESS ? ['--no-zygote', '--single-process', '--disable-gpu'] : [],
    })
    try {
      // Use a mouse even at phone width to exercise real hover media queries.
      const page = await browser.newPage({ viewport: { width, height: 960 }, colorScheme: theme, serviceWorkers: 'block' })
      page.setDefaultTimeout(5000)
      await page.route(origin + '/**', route => {
        const path = new URL(route.request().url()).pathname
        return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
      })
      const capture = async name => {
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark')
        if (out) await page.screenshot({ path: join(out, name + '-' + theme + '-' + width + '.png') })
      }

      // C1, C4 · U-25, U-49, C-18, P-08
      await page.goto(origin + '/#/p/cc/group?tab=board')
      const card = page.locator('li[data-sortable=true]').first()
      const pin = card.locator('[data-pin-button]')
      const handle = card.locator('[data-drag-handle]')
      await expect(pin).toHaveCSS('opacity', '0.55')
      const base = await style(card, 'backgroundColor')
      const border = await style(card, 'borderTopColor')
      await card.hover({ position: { x: 8, y: 8 } })
      await expect(pin).toHaveCSS('opacity', '1')
      await expect(handle).toHaveCSS('opacity', '1')
      await expect(card).not.toHaveCSS('background-color', base)
      await expect(card).not.toHaveCSS('border-top-color', border)
      await capture('board')
      await handle.hover()
      await expect(page.getByRole('tooltip')).toContainText(await handle.getAttribute('aria-label'))
      await page.mouse.move(0, 0)
      await expect(handle).toHaveCSS('opacity', '0.55')
      await pin.focus()
      await expect(pin).toHaveCSS('opacity', '1')

      // C2 · U-02, M-06
      await page.goto(origin + '/#/p/cc/knowledge')
      await page.locator('button[aria-controls=doc-direction]').click()
      const rule = page.locator('button[aria-controls^=doc-rule-]').first()
      const arrow = rule.locator('svg').last()
      const normal = await style(rule, 'backgroundColor')
      await rule.hover()
      await expect(arrow).toHaveCSS('translate', '3px')
      await expect(rule).not.toHaveCSS('background-color', normal)
      await capture('rule')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(arrow).toHaveCSS('translate', 'none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })

      // C3 · U-02, U-25
      await page.goto(origin + '/#/p/cc/group')
      const brief = page.getByRole('button', { name: /派工说明.*T-19/ }).last()
      await brief.click()
      const rows = brief.locator('..').locator('ol li button')
      await expect(rows).toHaveCount(2)
      const clear = await style(rows.first(), 'backgroundColor')
      await rows.first().hover()
      await expect(rows.first()).not.toHaveCSS('background-color', clear)
      await rows.last().hover()
      await expect(rows.first()).toHaveCSS('background-color', clear)
      await expect(rows.last()).not.toHaveCSS('background-color', clear)
      await capture('criteria')
      console.log(width, theme, 'C1–C4 passed')
    } finally {
      await browser.close()
    }
  }
}
