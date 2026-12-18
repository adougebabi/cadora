// cadora: T-546 C1
// Group chat technical plan card: one rounded container, no nested filled box; the title, the two points
// (core change, risk) and the footnote sit directly in the card. Checked at phone and PC widths.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 768, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/group`)
    const card = page.locator('[data-message-id="cad-plan-ready"] article[data-pattern-card]')
    await card.waitFor({ state: 'visible', timeout: 15000 })
    await card.scrollIntoViewIfNeeded()

    const shape = await card.evaluate((el) => {
      const transparent = (c) => c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c)
      const cardBg = getComputedStyle(el).backgroundColor
      const cardBox = el.getBoundingClientRect()
      const boxes = []
      for (const d of el.querySelectorAll('*')) {
        // Buttons in the action area are filled by design; anything else filled and block-sized is a nested box.
        if (d.closest('[data-plan-actions] a, [data-plan-actions] button')) continue
        const s = getComputedStyle(d)
        if (transparent(s.backgroundColor) || s.backgroundColor === cardBg) continue
        const r = d.getBoundingClientRect()
        if (r.height > 30 || r.width > cardBox.width * 0.6) boxes.push(`${d.tagName}.${d.className}`.slice(0, 120))
      }
      return { radius: parseFloat(getComputedStyle(el).borderTopLeftRadius), boxes, overflow: el.scrollWidth - el.clientWidth }
    })
    assert.ok(shape.radius >= 8, `card should be a rounded container (radius ${shape.radius}) at ${width}`)
    assert.deepEqual(shape.boxes, [], `no nested filled box inside the plan card at ${width}`)
    assert.ok(shape.overflow <= 0, `card content overflows by ${shape.overflow}px at ${width}`)

    // Exactly two points, in order, each its own row and a direct part of the card body.
    const points = card.locator('[data-plan-point]')
    assert.equal(await points.count(), 2, `two plan points at ${width}`)
    assert.equal((await points.nth(0).innerText()).trim(), '核心改动：新增收录后 2 个采集接口（拟拆分 3 个开发任务）')
    assert.equal((await points.nth(1).innerText()).trim(), '风险提示：旧项目的收藏数据需等待验证')
    const [change, risk] = [await points.nth(0).boundingBox(), await points.nth(1).boundingBox()]
    assert.ok(risk.y >= change.y + change.height - 1, `risk point sits below the core change at ${width}`)
    // The risk row: warning icon and a colour different from the ordinary body copy.
    assert.equal(await points.nth(1).locator('svg').count(), 1, `risk row has a warning icon at ${width}`)
    const colors = await card.evaluate((el) => ({
      body: getComputedStyle(el.querySelector('[data-plan-point="change"]')).color,
      risk: getComputedStyle(el.querySelector('[data-plan-point="risk"]')).color,
    }))
    assert.notEqual(colors.risk, colors.body, `risk row colour differs from body copy at ${width}`)

    const text = await card.innerText()
    assert.match(text, /消息收敛后继续技术方案/)
    assert.match(text, /确认后自动创建拆解开发任务 3 个任务/)
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t546-plan-card: ok')
