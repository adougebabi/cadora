// cadora: T-545 C1
// cadora: T-545 C2
// Group chat investigation card: one rounded container, no nested grey box; summary, evidence chips, the follow-up
// task chip (one line) and the recorded-task line sit directly in the card. Checked at phone and PC widths.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/group`)
    const card = page.locator('[data-message-id="cad-filter-investigation"] article[data-pattern-card]')
    await card.waitFor({ state: 'visible', timeout: 15000 })
    await card.scrollIntoViewIfNeeded()

    const shape = await card.evaluate((el) => {
      const transparent = (c) => c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c)
      const cardBg = getComputedStyle(el).backgroundColor
      const boxes = []
      for (const d of el.querySelectorAll('*')) {
        const s = getComputedStyle(d)
        if (transparent(s.backgroundColor) || s.backgroundColor === cardBg) continue
        const r = d.getBoundingClientRect()
        // Chips and pills are fine; a filled block taller than a chip row is a nested box.
        if (r.height > 30 || r.width > el.getBoundingClientRect().width * 0.6) boxes.push(`${d.tagName}.${d.className}`.slice(0, 120))
      }
      return { radius: parseFloat(getComputedStyle(el).borderTopLeftRadius), boxes, overflow: el.scrollWidth - el.clientWidth }
    })
    assert.ok(shape.radius >= 8, `card should be a rounded container (radius ${shape.radius}) at ${width}`)
    assert.deepEqual(shape.boxes, [], `no nested filled box inside the card at ${width}`)
    assert.ok(shape.overflow <= 0, `card content overflows by ${shape.overflow}px at ${width}`)

    // Card head: a processing state shown as words plus an icon, not by colour alone.
    const status = card.locator('[data-investigation-status]')
    await status.waitFor({ state: 'visible', timeout: 5000 })
    assert.equal((await status.innerText()).trim(), '已派生任务', `status text at ${width}`)
    assert.equal(await status.locator('svg').count(), 1, `status icon at ${width}`)

    const text = await card.innerText()
    assert.match(text, /切换项目.*标签筛选/, `investigation title at ${width}`)
    assert.match(text, /共用.*筛选条件.*清空旧标签/, `investigation summary at ${width}`)

    // Evidence: micro label + two source chips that open their tasks.
    await card.getByText('证据来源', { exact: true }).waitFor({ state: 'visible' })
    for (const id of ['T-244', 'T-245']) {
      const source = card.getByRole('button', { name: new RegExp(`^${id}\\b`) })
      assert.equal((await source.innerText()).trim(), id, `source task chip at ${width}`)
      await source.click()
      await page.waitForURL(`**/#/p/cadora/task/${id}`, { timeout: 5000 })
      await page.goBack()
      await card.waitFor({ state: 'visible' })
    }

    // Recorded line: plain text in the card, not another filled chip or box.
    const footer = card.locator('footer')
    assert.match((await footer.innerText()).trim(), /^已记录待办：\s*1\s*项$/, `recorded task count at ${width}`)
    const filled = await footer.evaluate((f) => [...f.querySelectorAll('*')]
      .filter(d => !/^(transparent|rgba\(.*,\s*0\))$/.test(getComputedStyle(d).backgroundColor)).length)
    assert.equal(filled, 0, `recorded-task line should be plain text at ${width}`)

    // Follow-up: one-line task chip with the full title.
    const follow = card.getByRole('button', { name: 'T-247 · 切换项目时清空旧标签筛选' })
    await follow.waitFor({ state: 'visible', timeout: 5000 })
    const lines = await follow.evaluate((b) => {
      const chip = b.firstElementChild
      return chip.getBoundingClientRect().height / parseFloat(getComputedStyle(chip).lineHeight || '16')
    })
    assert.ok(lines < 2, `follow-up chip wraps (${lines.toFixed(2)} lines) at ${width}`)

    // The follow-up chip opens the task.
    await follow.click()
    await page.waitForURL(/#\/p\/cadora\/task\/T-247$/, { timeout: 5000 })
    await page.close()
  }
  console.log('t545 investigation card: ok')
} finally {
  await browser.close()
}
