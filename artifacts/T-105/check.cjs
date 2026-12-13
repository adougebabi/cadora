// T-105: @bot / task id / commit / PR references in message text.
// cd web && VITE_DATA=mock pnpm build && node ../artifacts/T-105/check.cjs
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('../../web/node_modules/@playwright/test')
const dist = path.join(__dirname, '../../web/dist')
const out = __dirname

async function check(width) {
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('http://mock/**', route => {
      const p = new URL(route.request().url()).pathname
      return route.fulfill({ path: dist + (p === '/' ? '/index.html' : p) })
    })
    await page.goto('http://mock/#/p/cadora/group')
    const msg = page.locator('[data-message-id="cad-g-refs"]')
    await msg.waitFor()
    await msg.scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    const tip = page.getByRole('tooltip')
    const away = async () => {
      await page.mouse.move(1, 1)
      await tip.waitFor({ state: 'hidden' })
    }

    // C1: @bot is a highlighted button; tooltip shows name + current state
    const mention = msg.locator('[data-mention="cad-qa"]')
    assert.equal((await mention.textContent()).trim(), 'QA Bot') // T-187: capsule without the raw @
    await mention.hover()
    await tip.waitFor()
    const mt = await tip.textContent()
    assert.match(mt, /QA Bot · 工作中 · 验证任务筛选/, mt)
    await away()

    // C2: task chip; tooltip shows state + bot
    const chip = msg.locator('[data-task-chip="T-48"]')
    await chip.hover()
    await tip.waitFor()
    const ct = await tip.textContent()
    assert.match(ct, /执行 Codex Bot/, ct)
    await away()

    // C3: commit and PR links to the repository
    const commit = msg.getByRole('link', { name: '在仓库打开 commit 3f9c2ab' })
    assert.equal(await commit.getAttribute('href'), 'https://github.com/you/cadora/commit/3f9c2ab')
    const pr = msg.getByRole('link', { name: '在仓库打开 PR #212' })
    assert.equal(await pr.getAttribute('href'), 'https://github.com/you/cadora/pull/212')

    // C5: nothing wider than the bubble, every reference has a ≥44px target
    const report = await msg.evaluate(li => {
      const bubble = li.querySelector('article') ?? li
      const b = bubble.getBoundingClientRect()
      const bad = []
      if (bubble.scrollWidth > bubble.clientWidth + 1) bad.push('bubble content wider than bubble')
      for (const el of bubble.querySelectorAll('[data-mention], [data-task-chip], a')) {
        const r = el.getBoundingClientRect()
        if (r.right > b.right + 0.5) bad.push('reference outside bubble: ' + el.textContent)
        const after = getComputedStyle(el, '::after')
        const h = Math.max(r.height, parseFloat(after.height) || 0)
        const w = Math.max(r.width, parseFloat(after.width) || 0, parseFloat(after.minWidth) || 0)
        if (h < 43.5 || w < 43.5) bad.push(`hit ${Math.round(w)}x${Math.round(h)}: ${el.textContent}`)
      }
      return { bad, x: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    })
    assert.deepEqual(report.bad, [])
    assert.equal(report.x, 0, 'page scrolls horizontally')

    await msg.screenshot({ path: `${out}/refs-${width}-bubble.png` })
    await page.screenshot({ path: `${out}/refs-${width}.png` })

    // C1: click opens the bot's detail sheet
    await mention.click()
    const sheet = page.getByRole('dialog')
    await sheet.waitFor()
    assert.match(await sheet.textContent(), /QA Bot/)
    assert.deepEqual(errors, [])
    console.log(`${width}: ok`)
  } finally {
    await browser.close()
  }
}

;(async () => { for (const w of [375, 768]) await check(w) })().catch(e => { console.error(e); process.exit(1) })
