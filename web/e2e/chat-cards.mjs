// T-45 chat cards: screenshots at 375 / 768, checks overflow, card bounds and 44px hit areas.
// usage: node e2e/chat-cards.mjs <base-url> <out-dir>   (run against VITE_DATA=mock)
import { chromium } from '@playwright/test'
const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
const problems = []
for (const w of [375, 768]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 2, hasTouch: w === 375, isMobile: w === 375 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => problems.push(e.message))
  for (const conv of ['pm', 'group']) {
    await page.goto(`${base}/#/p/cc/${conv}`)
    await page.locator('article').first().waitFor()
    await page.waitForTimeout(600)
    const report = await page.evaluate(() => {
      const log = document.querySelector('[role=log]').getBoundingClientRect()
      const out = []
      for (const a of document.querySelectorAll('[role=log] article')) {
        const r = a.getBoundingClientRect()
        if (r.left < log.left - 0.5 || r.right > log.right + 0.5) out.push(`card overflows log: ${a.textContent.slice(0, 20)}`)
        if (a.scrollWidth > a.clientWidth + 1) out.push(`card content wider than card: ${a.textContent.slice(0, 20)}`)
        for (const el of a.querySelectorAll('button, a')) {
          const b = el.getBoundingClientRect()
          const after = getComputedStyle(el, '::after')
          const ah = after.content !== 'none' ? parseFloat(after.height) : 0
          if (Math.max(b.height, ah) < 43.5) out.push(`hit area ${Math.round(b.height)}px: ${el.textContent.slice(0, 16)}`)
        }
      }
      return { out, x: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    })
    if (report.x > 0) problems.push(`${conv}@${w}: page scrolls horizontally by ${report.x}px`)
    problems.push(...report.out.map((s) => `${conv}@${w}: ${s}`))
    const shoot = async (name) => {
      const h = await page.evaluate(() => document.querySelector('[role=log]').scrollHeight + 300)
      await page.setViewportSize({ width: w, height: h })
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${out}/${name}.png`, fullPage: true })
      await page.setViewportSize({ width: w, height: 900 })
    }
    await shoot(`${conv}-${w}`)
    const more = page.getByRole('button', { name: '展开' }).first()
    if (await more.count()) {
      await more.click()
      await shoot(`${conv}-${w}-expanded`)
    }
  }
  await ctx.close()
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'no problems')
