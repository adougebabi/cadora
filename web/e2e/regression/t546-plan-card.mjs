// cadora: T-546 C1
// Group chat technical plan card: one rounded container with core change, risk and acceptance criteria.
// Checked at phone, tablet and PC widths.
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
    await card.getByRole('link', { name: '查看完整方案文档' }).waitFor({ state: 'visible', timeout: 15000 })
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

    // Each structured point has its own row with data from the plan.
    const points = card.locator('[data-plan-point]')
    const labels = (await points.locator('dt').allTextContents()).map(text => text.trim())
    assert.deepEqual(labels, ['核心改动：', '风险提示：', '验收标准：'], `structured plan labels at ${width}`)
    assert.match(await points.nth(0).locator('dd').innerText(), /新增消息摘录表.*摘录接口/)
    assert.match(await points.nth(1).locator('dd').innerText(), /收藏数据迁移.*验证/)
    assert.match(await points.nth(2).locator('dd').innerText(), /当重复摘录时，应返回同一条记录/)
    const [change, risk, criteria] = await Promise.all([0, 1, 2].map(index => points.nth(index).boundingBox()))
    assert.ok(risk.y >= change.y + change.height - 1, `risk point sits below the core change at ${width}`)
    assert.ok(criteria.y >= risk.y + risk.height - 1, `criteria sit below the risk at ${width}`)
    // The risk row: warning icon and a colour different from the ordinary body copy.
    assert.equal(await points.nth(1).locator('svg').count(), 1, `risk row has a warning icon at ${width}`)
    const colors = await card.evaluate((el) => ({
      body: getComputedStyle(el.querySelector('[data-plan-point="change"]')).color,
      risk: getComputedStyle(el.querySelector('[data-plan-point="risk"]')).color,
    }))
    assert.notEqual(colors.risk, colors.body, `risk row colour differs from body copy at ${width}`)

    const text = await card.innerText()
    assert.match(text, /消息摘录后端技术方案/)
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t546-plan-card: ok')
