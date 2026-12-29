// cadora: T-545 C1
// cadora: T-545 C2
// Group chat investigation card (Cadora Iris 12 调查建议): status, title, one-line conclusion, an evidence inset,
// the recorded-task line and 查看任务; the full report (source chips) opens in a side panel. Phone and PC widths.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/group`)
    const card = page.locator('[data-message-id="cad-filter-investigation"] article[data-pattern-card]')
    await card.waitFor({ state: 'visible', timeout: 15000 })
    await card.scrollIntoViewIfNeeded()

    const shape = await card.evaluate(el => ({ radius: parseFloat(getComputedStyle(el).borderTopLeftRadius), overflow: el.scrollWidth - el.clientWidth }))
    assert.ok(shape.radius >= 8, `card should be a rounded container (radius ${shape.radius}) at ${width}`)
    assert.ok(shape.overflow <= 0, `card content overflows by ${shape.overflow}px at ${width}`)
    // One evidence inset at most; the long report is not inlined.
    assert.ok(await card.locator('[data-slot="chat-card-inset"], ul[aria-label="证据摘要"]').count() <= 2, `evidence inset at ${width}`)
    assert.equal(await card.getByText(/现象复现：/).count(), 0, `reproduction stays in the report at ${width}`)

    // Card head: a processing state shown as words plus an icon, not by colour alone.
    const status = card.locator('[data-investigation-status]')
    await status.waitFor({ state: 'visible', timeout: 5000 })
    assert.equal((await status.innerText()).trim(), '已派生任务', `status text at ${width}`)
    // The eyebrow carries the status icon next to the words.
    assert.equal(await status.evaluate(el => { let n = el.parentElement; while (n && !n.querySelector('svg')) n = n.parentElement; return n?.querySelectorAll('svg').length ?? 0 }), 1, `status icon at ${width}`)

    const text = await card.innerText()
    assert.match(text, /切换项目.*标签筛选/, `investigation title at ${width}`)
    assert.match(text, /共用.*筛选条件.*清空旧标签/, `investigation summary at ${width}`)

    // Recorded line: plain text in the card.
    assert.match((await card.locator('[data-slot="investigation-recorded"]').innerText()).trim(), /^已记录待办：\s*1\s*项$/, `recorded task count at ${width}`)

    // Full report: source chips open their tasks.
    for (const id of ['T-244', 'T-245']) {
      await card.getByRole('button', { name: '查看完整报告' }).click()
      const sheet = page.getByRole('dialog', { name: '调查报告' })
      await sheet.getByText('证据来源', { exact: true }).waitFor({ state: 'visible' })
      await sheet.getByRole('button', { name: new RegExp(`^${id}\\b`) }).click()
      await page.waitForURL(`**/#/p/cadora/task/${id}`, { timeout: 5000 })
      await page.goBack()
      await card.waitFor({ state: 'visible' })
    }

    // Follow-up: 查看任务 opens the derived task.
    await card.getByRole('button', { name: '查看任务' }).click()
    await page.waitForURL(/#\/p\/cadora\/task\/T-247$/, { timeout: 5000 })
    await page.close()
  }
  console.log('t545 investigation card: ok')
} finally {
  await browser.close()
}
