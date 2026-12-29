// cadora: T-551 C2
// Project settings «额度与用量» tab: a summary row (实例数 / 近 24h 无运行 / 已折叠), the 5 小时 / 24 小时 / 7 天 window
// switch, and engine-instance cards in two columns on desktop (one on phone). Each card carries 空间 · 引擎 name,
// a status label, the bot rows (input / output tokens with share, run count), today's spend and the last activity.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  for (const [width, columns] of [[1280, 2], [390, 1]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/settings?tab=quota`)
    const tab = page.getByRole('tab', { name: '额度与用量' })
    await tab.waitFor({ state: 'visible', timeout: 15000 })
    assert.equal(await tab.getAttribute('aria-selected'), 'true', `quota tab selected at ${width}`)

    const grid = page.locator('[data-quota-grid]')
    const cards = grid.locator('article')
    await cards.first().waitFor({ state: 'visible', timeout: 15000 })

    const section = page.locator('section[aria-label="引擎实例用量"]')
    const summary = (await section.locator('dl').first().innerText()).replace(/\s+/g, ' ')
    assert.match(summary, /引擎实例 \d+/, `instance count at ${width}: ${summary}`)
    assert.match(summary, /近 24h 无运行 \d+/, `idle-in-24h count at ${width}: ${summary}`)
    assert.match(summary, /已折叠 \d+/, `folded count at ${width}: ${summary}`)
    for (const name of ['5 小时', '24 小时', '7 天']) {
      assert.equal(await section.getByRole('radio', { name }).or(section.getByRole('button', { name })).count(), 1, `window ${name} at ${width}`)
    }

    const cols = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length)
    assert.equal(cols, columns, `instance grid columns at ${width}`)

    const count = await cards.count()
    assert.ok(count >= 1, `at least one instance card at ${width}`)
    for (let i = 0; i < count; i++) {
      const card = cards.nth(i)
      assert.match(await card.locator('h3').innerText(), /\S+ · \S+/, `space · engine name on card ${i} at ${width}`)
      assert.match(await card.innerText(), /正常|额度受限|额度余额未知/, `status label on card ${i} at ${width}`)
      const table = card.locator('table')
      assert.match(await table.locator('thead').innerText(), /输入 \/ 输出 token/, `token column on card ${i} at ${width}`)
      const row = (await table.locator('tbody tr').first().innerText()).replace(/\s+/g, ' ')
      assert.match(row, /\/.*\d+% .*\d+ 次|\/.*\d+%.*\d+ 次/, `bot row with tokens, share and runs on card ${i} at ${width}: ${row}`)
      const foot = (await card.locator('dl').first().innerText()).replace(/\s+/g, ' ')
      assert.match(foot, /今日花费 (\$\d+\.\d{2}|未知)/, `today's spend on card ${i} at ${width}: ${foot}`)
      assert.match(foot, /最近活动 \S/, `last activity on card ${i} at ${width}: ${foot}`)
    }
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t551-quota-grid: ok')
