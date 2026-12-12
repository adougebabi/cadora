// VITE_DATA=mock pnpm build && node e2e/t88-pills.mjs ../artifacts/T-88
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--no-zygote', '--single-process', '--disable-gpu', '--disable-software-rasterizer'] : [] })
try {
  const page = await browser.newPage({ colorScheme: 'light', serviceWorkers: 'block' })
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('http://cadora.test/#/p/cadora/task/T-88', { waitUntil: 'load' })
    const card = page.locator('section').filter({ has: page.locator('> header h2', { hasText: '验收标准' }) })
    const pills = card.locator('li [data-pill]')
    // C1–C4 (C-12, U-34)
    await expect(pills).toHaveText(['通过', '基线失败', '跳过', '失败'])
    await page.evaluate(() => document.fonts.ready)
    await card.evaluate(el => el.scrollIntoView({ block: 'center' }))
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
      await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
      // C5 (U-28, U-33). Convert the computed OKLCH colors to sRGB.
      const results = await pills.evaluateAll(nodes => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
        function luminance(color) {
          ctx.clearRect(0, 0, 1, 1)
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 1, 1)
          const [r, g, b, a] = Array.from(ctx.getImageData(0, 0, 1, 1).data, v => v / 255)
          if (a !== 1) throw Error('Expected opaque pill color')
          const linear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
          return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        }
        return nodes.map(el => {
          const style = getComputedStyle(el)
          const fg = luminance(style.color)
          const bg = luminance(style.backgroundColor)
          const rect = el.getBoundingClientRect()
          return {
            palette: el.dataset.pill, bg: style.backgroundColor,
            icons: Array.from(el.querySelectorAll('svg'), icon => icon.innerHTML),
            contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
            visible: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth,
          }
        })
      })
      expect(results.map(r => r.palette)).toEqual(['success', 'warning', 'neutral', 'danger'])
      expect(results.map(r => r.icons.length)).toEqual([1, 1, 0, 1])
      expect(new Set(results.flatMap(r => r.icons)).size).toBe(3)
      expect(new Set(results.map(r => r.bg)).size).toBe(4)
      for (const result of results) {
        expect(result.visible).toBe(true)
        expect(result.contrast).toBeGreaterThanOrEqual(4.5)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      console.log(width, theme, results.map(r => r.contrast.toFixed(2)))
      if (out) await page.screenshot({ path: join(out, `${theme}-${width}.png`) })
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(pills.first()).toHaveCSS('transition-duration', '0s')
  }
} finally {
  await browser.close()
}
