// cadora: T-739 C1
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = process.argv[2]?.replace(/\/$/, '')
assert.ok(base, 'usage: node t739-project-settings-scroll.mjs <preview-url>')
const browser = await chromium.launch()
try {
  for (const width of [1024, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' })
    await page.goto(`${base}/#/p/cadora/settings`)
    await page.getByRole('tab', { name: /成员与 Bot/ }).waitFor({ state: 'visible' })
    const result = await page.evaluate(() => {
      const main = document.querySelector('main')
      if (!main) throw new Error('layout main is missing')
      const scrollers = [...document.querySelectorAll('body *')].filter(element => {
        const style = getComputedStyle(element)
        return ['auto', 'scroll'].includes(style.overflowY) && element.scrollHeight > element.clientHeight
      })
      const documentScrollable = document.scrollingElement.scrollHeight > document.scrollingElement.clientHeight
      const panel = [...main.querySelectorAll('[role="tabpanel"]')].find(element => getComputedStyle(element).display !== 'none')
      const last = panel?.lastElementChild
      if (!last) throw new Error('active project settings content is missing')
      last.scrollIntoView({ block: 'end' })
      const rect = last?.getBoundingClientRect()
      const mainRect = main.getBoundingClientRect()
      return {
        scrollTop: main.scrollTop,
        maxScroll: main.scrollHeight - main.clientHeight,
        scrollers: scrollers.map(element => element.tagName.toLowerCase()),
        documentScrollable,
        lastBottom: rect?.bottom,
        mainBottom: mainRect.bottom,
      }
    })
    assert.ok(result.maxScroll > 0, `${width}: fixture must overflow the viewport`)
    assert.ok(result.scrollTop > 0, `${width}: main did not scroll to the last section`)
    assert.ok(result.maxScroll - result.scrollTop <= 1, `${width}: main did not reach its bottom`)
    assert.deepEqual(result.scrollers, ['main'], `${width}: expected main to be the only vertical scroller`)
    assert.equal(result.documentScrollable, false, `${width}: document must not add another scroller`)
    assert.ok(result.lastBottom <= result.mainBottom + 1, `${width}: last section is clipped below main`)
    await page.close()
  }
  console.log('ok t739-project-settings-scroll')
} finally {
  await browser.close()
}
