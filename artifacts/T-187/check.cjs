// T-187: own bubble, composer placeholder and inline chips are the same in the group chat and the PM chat.
// cd web && VITE_DATA=mock pnpm build && node ../artifacts/T-187/check.cjs
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('../../web/node_modules/@playwright/test')
const dist = path.join(__dirname, '../../web/dist')
const out = __dirname
const INDIGO = 'rgb(79, 70, 229)'

async function check(width, chat) {
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width, height: 860 }, deviceScaleFactor: 2 })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('http://mock/**', route => {
      const p = new URL(route.request().url()).pathname
      return route.fulfill({ path: dist + (p === '/' ? '/index.html' : p) })
    })
    await page.goto(`http://mock/#/p/cadora/${chat}`)
    const box = page.locator('[data-testid=composer-frame] textarea')
    await box.waitFor()

    // C2: Chinese placeholder, no English prompt
    const ph = await box.getAttribute('placeholder')
    assert.match(ph, /[一-鿿]/, ph)
    assert.doesNotMatch(ph, /Ask|cadora/i, ph)

    // C1: send a message; own bubble is Indigo, no own name or "(me)"
    await box.fill('@QA Bot 看下 T-48 吧')
    await box.press('Enter')
    const own = page.locator('.chat-own').last()
    await own.waitFor()
    await page.waitForTimeout(600)
    const row = own.locator('xpath=ancestor::li[1]')
    const rowText = await row.innerText()
    assert.doesNotMatch(rowText, /\(me\)|（我）/, rowText)
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.classList.toggle('dark', t === 'dark'), theme)
      assert.equal(await own.evaluate(el => getComputedStyle(el).backgroundColor), INDIGO, `${theme} bubble colour`)
    }
    await page.evaluate(() => document.documentElement.classList.remove('dark'))

    // C3: bot and task id are clickable capsules; no raw "@QA Bot" or bare "T-48" text in the bubble
    const mention = own.locator('[data-mention]')
    const chip = own.locator('[data-task-chip="T-48"]')
    assert.equal(await mention.count(), 1)
    assert.equal(await chip.count(), 1)
    assert.equal((await mention.innerText()).trim(), 'QA Bot')
    const loose = await own.evaluate(el => {
      const c = el.cloneNode(true)
      c.querySelectorAll('[data-mention], [data-task-chip]').forEach(n => n.remove())
      return c.textContent
    })
    assert.doesNotMatch(loose, /@|T-\d+/, loose)
    const log = await page.locator('ol[role=log]').innerText()
    assert.doesNotMatch(log, /@(QA Bot|DevOps Bot|Codex Bot|PM Bot)/, 'raw @ mention on page')

    await page.screenshot({ path: `${out}/${chat}-${width}.png` })

    // C5: tapping the task capsule opens the task detail
    await chip.click()
    await page.waitForURL(/#\/p\/cadora\/task\/T-48/)
    assert.deepEqual(errors, [])
    console.log(`${chat} ${width}: ok (placeholder「${ph}」)`)
  } finally {
    await browser.close()
  }
}

;(async () => {
  for (const w of [375, 768]) for (const c of ['group', 'pm']) await check(w, c)
})().catch(e => { console.error(e); process.exit(1) })
