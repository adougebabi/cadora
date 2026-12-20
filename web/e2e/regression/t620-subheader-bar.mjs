// cadora: T-620 C1 C2 C3
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    const headerBottom = () => page.locator('main header:has(h1)').evaluate(el => el.getBoundingClientRect().bottom)

    // C1: the board filter row stays pinned under the page header while the board scrolls.
    await page.goto(`${base}/#/p/cadora/group?tab=board`)
    const toolbar = page.getByTestId('board-toolbar')
    await toolbar.waitFor()
    const scrolled = await toolbar.evaluate(el => {
      let scroller = el.parentElement
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      scroller.scrollTop = 600
      return scroller.scrollTop
    })
    assert.ok(scrolled > 0, `${width}px board scrolls`)
    await page.waitForTimeout(100)
    const top = await toolbar.evaluate(el => el.getBoundingClientRect().top)
    assert.equal(top, await headerBottom(), `${width}px board filter row is pinned under the header`)

    // C2: the knowledge second row sits flush under the header with one opaque band and one divider.
    await page.goto(`${base}/#/p/cadora/knowledge`)
    const bar = page.locator('[data-sub-header-bar]')
    await page.getByTestId('knowledge-sections').waitFor()
    const band = await bar.evaluate(el => {
      const style = getComputedStyle(el)
      return { top: el.getBoundingClientRect().top, bg: style.backgroundColor, border: style.borderBottomWidth, underlines: el.querySelectorAll('[data-ui-tabs]').length }
    })
    assert.equal(band.top, await headerBottom(), `${width}px knowledge row is flush with the header`)
    assert.notEqual(band.bg, 'rgba(0, 0, 0, 0)', `${width}px knowledge row is opaque`)
    assert.equal(band.border, '1px', `${width}px knowledge row has one divider`)
    assert.equal(band.underlines, 0, `${width}px knowledge row uses chips, not underline tabs`)

    // C3: every second row uses the same capsule chips.
    for (const path of ['/p/cadora/group?tab=board', '/p/cadora/knowledge', '/p/cadora/group']) {
      await page.goto(`${base}/#${path}`)
      await page.locator('[data-sub-header-bar] [data-ui-chip]').first().waitFor()
      assert.equal(await page.locator('[data-sub-header-bar] [data-ui-tabs]').count(), 0, `${width}px ${path}: no underline tabs in the second row`)
    }
    await page.close()
  }
  console.log('ok t620-subheader-bar')
} finally {
  await browser.close()
}
