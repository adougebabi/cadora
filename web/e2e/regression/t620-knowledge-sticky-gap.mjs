// cadora: T-620 C2
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const headerBottom = page => page.locator('main header:has(h1)').evaluate(el => el.getBoundingClientRect().bottom)

// C2: on PC the knowledge second row is flush under the header, opaque, with one divider and no strip between lines.
const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    for (const tab of ['', '?tab=library', '?tab=history']) {
      await page.goto(`${base}/#/p/cadora/knowledge${tab}`)
      const bar = page.locator('[data-sub-header-bar]')
      await bar.waitFor()
      await page.waitForTimeout(300)
      const label = `${width}px knowledge${tab}`
      const band = await bar.evaluate(el => {
        const style = getComputedStyle(el)
        const box = el.getBoundingClientRect()
        // Every horizontal divider drawn inside the bar besides its own bottom border.
        const inner = [...el.querySelectorAll('*')].filter(node => {
          const s = getComputedStyle(node)
          return node.getClientRects().length && parseFloat(s.borderBottomWidth) > 0 && node.getBoundingClientRect().width > box.width / 2
        }).length
        return { top: box.top, bottom: box.bottom, bg: style.backgroundColor, border: style.borderBottomWidth, inner }
      })
      assert.equal(band.top, await headerBottom(page), `${label}: the row is flush with the header`)
      assert.notEqual(band.bg, 'rgba(0, 0, 0, 0)', `${label}: the row is opaque`)
      assert.equal(band.border, '1px', `${label}: the row has one divider`)
      assert.equal(band.inner, 0, `${label}: no second divider leaves a strip inside the row`)
      // Scroll whatever scrolls below; the row must not move and content must start at or below its divider.
      const after = await page.evaluate(bottom => {
        for (const el of document.querySelectorAll('main *')) {
          if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 5) {
            el.scrollTop = 400
            return { scrollerTop: el.getBoundingClientRect().top, bottom }
          }
        }
        return { scrollerTop: bottom, bottom }
      }, band.bottom)
      assert.ok(after.scrollerTop >= after.bottom - 0.5, `${label}: content scrolls below the row, not through a gap`)
      const moved = await bar.evaluate(el => el.getBoundingClientRect().top)
      assert.equal(moved, band.top, `${label}: the row stays in place while content scrolls`)
    }
    await page.close()
  }
  console.log('ok t620-knowledge-sticky-gap')
} finally {
  await browser.close()
}
