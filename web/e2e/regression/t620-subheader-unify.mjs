// cadora: T-620 C3
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const headerBottom = page => page.locator('main header:has(h1)').evaluate(el => el.getBoundingClientRect().bottom)

// C3: every PC second row (board filters, knowledge sections, group chat filters) is the same SubHeaderBar with capsule chips.
const rows = [
  ['看板筛选', '/p/cadora/group?tab=board'],
  ['知识分区', '/p/cadora/knowledge'],
  ['群聊筛选', '/p/cadora/group'],
]
const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    let reference
    for (const [name, path] of rows) {
      await page.goto(`${base}/#${path}`)
      const bar = page.locator('[data-sub-header-bar]')
      await bar.locator('[data-ui-chip]').first().waitFor()
      const label = `${width}px ${name}`
      assert.equal(await bar.count(), 1, `${label}: one second row`)
      assert.equal(await bar.locator('[data-ui-tabs]').count(), 0, `${label}: no underline tabs mixed in`)
      const look = await bar.evaluate(el => {
        const s = getComputedStyle(el)
        const chip = el.querySelector('[data-ui-chip-capsule]')
        const c = getComputedStyle(chip)
        const pressed = el.querySelector('[data-ui-chip][aria-pressed="true"] [data-ui-chip-capsule]')
        return {
          top: el.getBoundingClientRect().top - el.closest('main').querySelector('header').getBoundingClientRect().bottom,
          position: s.position, divider: s.borderBottomWidth, dividerColor: s.borderBottomColor, bg: s.backgroundColor,
          chipHeight: c.height, chipRadius: c.borderTopLeftRadius, chipFont: c.fontSize,
          pressedBg: pressed && getComputedStyle(pressed).backgroundColor,
        }
      })
      reference ??= look
      assert.deepEqual(look, reference, `${label}: same bar and chip styling as the board filter row`)
    }
    // Pages without a second row get none.
    await page.goto(`${base}/#/p/cadora/pm`)
    await page.locator('main header h1', { hasText: 'PM 直连' }).waitFor()
    await page.waitForTimeout(300)
    assert.equal(await page.locator('[data-sub-header-bar]').count(), 0, `${width}px PM 直连: no second row added`)
    await page.close()
  }
  console.log('ok t620-subheader-unify')
} finally {
  await browser.close()
}
