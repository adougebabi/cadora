// cadora: T-545 C4
// An investigation card with missing fields (older report: no reproduction line, nothing routed yet) says why in
// plain words; no "未知" / undefined placeholders anywhere in the card.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/?investigation=incomplete#/p/cadora/group`)
    const message = page.locator('[data-message-id="cad-filter-investigation"]')
    const card = message.locator('article[data-pattern-card]')
    await card.waitFor({ state: 'visible', timeout: 15000 })
    const text = await card.innerText()

    assert.match(text, /现象复现：\s*本次调查没有单独写复现说明，依据见上方证据来源。/, `missing reproduction reason at ${width}`)
    assert.match(text, /调查结论尚未附上主线任务记录。/, `missing routing reason at ${width}`)
    assert.equal((await card.locator('[data-investigation-status]').innerText()).trim(), '待分流', `status for an unrouted card at ${width}`)
    assert.doesNotMatch(text, /现象复现：[^\n]*\n[\s\S]*现象复现：/, `reproduction shown twice at ${width}`)
    for (const placeholder of ['未知', 'undefined', 'null', 'Unknown', 'NaN']) {
      assert.ok(!(await message.innerText()).includes(placeholder), `"${placeholder}" shown in the card at ${width}`)
    }
    await page.close()
  }
  console.log('t545 investigation missing fields: ok')
} finally {
  await browser.close()
}
