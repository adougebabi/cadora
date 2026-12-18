// cadora: T-546 C2
// Plan card head: the author's avatar and「方案师 · 架构设计 · time」stay on the card even when it follows another
// message of the same bot (the v2 note right before it), plus task id, waiting status (icon + word) and the doc link.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/group`)
    const row = page.locator('[data-message-id="cad-plan-ready"]')
    const card = row.locator('article[data-pattern-card]')
    await card.waitFor({ state: 'visible', timeout: 15000 })
    await card.scrollIntoViewIfNeeded()
    // The note just before the card is from the same bot, so this checks the card keeps its own head.
    assert.equal(await page.locator('[data-message-id="cad-plan-note"]').count(), 1, 'same-bot message precedes the plan card')

    const head = row.locator('[data-slot="message-head"]')
    await head.waitFor({ state: 'visible', timeout: 5000 })
    const text = (await head.innerText()).replace(/\s+/g, ' ')
    assert.match(text, /方案师 · 架构设计 ·/, `identity row at ${width}: ${text}`)
    assert.ok((await head.locator('time').count()) >= 1, `time on the identity row at ${width}`)
    const avatar = await row.evaluate((el) => {
      const first = el.querySelector(':scope > div > div:first-child')
      return !!first && first.querySelectorAll('img, svg').length > 0
    })
    assert.ok(avatar, `author avatar beside the plan card at ${width}`)

    assert.match(await card.innerText(), /T-60/)
    const pill = card.getByText('待确认方案', { exact: true })
    assert.equal(await pill.count(), 1, `waiting status label at ${width}`)
    assert.equal(await pill.locator('xpath=..').locator('svg').count() >= 1, true, `waiting status icon at ${width}`)
    assert.equal(await card.getByRole('link', { name: /查看完整方案文档/ }).count(), 1, `doc link at ${width}`)
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t546-plan-head: ok')
