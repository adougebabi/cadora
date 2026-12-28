// cadora: T-620 C1
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')

// C1 (Cadora Work Views W04): on PC the board filters sit in the 48px view header, which stays at the top
// of the scroll area, so they never scroll away. A short viewport makes the board scroll.
const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 420 } })
    await page.goto(`${base}/#/p/cadora/group?tab=board`)
    const toolbar = page.getByTestId('board-toolbar')
    await toolbar.waitFor()
    await page.getByTestId('kanban-board').waitFor()
    assert.equal(await toolbar.evaluate(el => !!el.closest('main header:has(h1)')), true, `${width}px: the filters are in the view header`)
    const scrolled = await page.getByTestId('kanban-board').evaluate(el => {
      let scroller = el.parentElement
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      scroller.scrollTop = 600
      return scroller.scrollTop
    })
    assert.ok(scrolled > 0, `${width}px: the board content scrolls`)
    await page.waitForTimeout(100)
    const top = await page.locator('main header:has(h1)').evaluate(el => Math.round(el.getBoundingClientRect().top - el.closest('main').getBoundingClientRect().top))
    assert.equal(top, 0, `${width}px: the header (with the filters) stays pinned`)
    assert.ok(await toolbar.isVisible(), `${width}px: the filters stay visible`)
    await page.getByRole('group', { name: '筛选任务' }).first().isVisible()
    await page.close()
  }
  console.log('ok t620-board-filter-sticky')
} finally {
  await browser.close()
}
