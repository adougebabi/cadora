// Screenshot every demo page at phone and desktop width, light and dark. Usage: node e2e/screens.mjs <baseURL> <outDir>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const pages = ['/', '/inbox', '/p/mist-tide/pm', '/p/mist-tide/group', '/p/mist-tide/task/T-91021', '/proto/P-9', '/spaces', '/p/mist-tide/settings', '/settings']
const browser = await chromium.launch()
const problems = []
for (const [w, h] of [[375, 812], [1280, 820]]) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 2 })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => problems.push(`${w} ${scheme}: ${e.message}`))
    page.on('console', (m) => m.type() === 'error' && problems.push(`${w} ${scheme} console: ${m.text()}`))
    for (const p of pages) {
      await page.goto(`${base}/#${p}`)
      await page.waitForTimeout(700)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 0) problems.push(`${w} ${scheme} ${p}: horizontal overflow ${overflow}px`)
      const name = `${w}-${scheme}-${p.replace(/[/$]/g, '_') || 'home'}.png`
      await page.screenshot({ path: `${out}/${name}`, fullPage: w === 375 })
    }
    await ctx.close()
  }
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'no problems')
