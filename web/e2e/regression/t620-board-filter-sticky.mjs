// cadora: T-620 C1
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const headerBottom = page => page.locator('main header:has(h1)').evaluate(el => el.getBoundingClientRect().bottom)

// C1: on PC the board filter row stays pinned under the page header while the board scrolls.
const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    await page.goto(`${base}/#/p/cadora/group?tab=board`)
    const toolbar = page.getByTestId('board-toolbar')
    await toolbar.waitFor()
    await page.getByTestId('kanban-board').waitFor()
    const scrolled = await toolbar.evaluate(el => {
      let scroller = el.parentElement
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      scroller.scrollTop = 600
      return scroller.scrollTop
    })
    assert.ok(scrolled > 0, `${width}px: the board content scrolls`)
    await page.waitForTimeout(100)
    // Cadora Iris: the toolbar sits in the white filter band (.board-iris-head) that is pinned as one piece.
    const box = await toolbar.evaluate(el => {
      const band = el.closest('.board-iris-head') ?? el
      return { top: band.getBoundingClientRect().top, bg: getComputedStyle(band).backgroundColor }
    })
    assert.equal(box.top, await headerBottom(page), `${width}px: the filter row stays pinned under the header`)
    assert.notEqual(box.bg, 'rgba(0, 0, 0, 0)', `${width}px: the pinned filter row is opaque`)
    await page.getByRole('group', { name: '筛选任务' }).first().isVisible()
    await page.close()
  }
  console.log('ok t620-board-filter-sticky')
} finally {
  await browser.close()
}
