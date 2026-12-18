// cadora: T-546 C4
// Plan card action area: secondary「退回修改」+ one solid primary「确认方案并开任务」, same height, beside the
// footnote「确认后自动创建拆解开发任务 3 个任务」; a plan card with missing fields shows no「未知」placeholder.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/group`)
    const card = page.locator('[data-message-id="cad-plan-ready"] article[data-pattern-card]')
    await card.waitFor({ state: 'visible', timeout: 15000 })
    await card.scrollIntoViewIfNeeded()

    const footer = card.locator('[data-plan-actions]')
    await footer.waitFor({ state: 'visible', timeout: 5000 })
    assert.match(await footer.innerText(), /确认后自动创建拆解开发任务 3 个任务/, `footnote copy at ${width}`)

    const back = footer.getByRole('link', { name: '退回修改', exact: true })
    const approve = footer.getByRole('link', { name: '确认方案并开任务', exact: true })
    assert.equal(await back.count(), 1)
    assert.equal(await approve.count(), 1)
    const [b, a] = [await back.boundingBox(), await approve.boundingBox()]
    assert.ok(Math.abs(b.height - a.height) < 0.5, `buttons same height at ${width}: ${b.height} vs ${a.height}`)

    // Only one solid (filled with the primary colour) button in the area.
    const solid = await footer.evaluate((el) => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--ui-primary)'
      el.appendChild(probe)
      const primary = getComputedStyle(probe).color
      probe.remove()
      return [...el.querySelectorAll('a, button')]
        .filter((x) => getComputedStyle(x).backgroundColor === primary)
        .map((x) => x.textContent.trim())
    })
    assert.deepEqual(solid, ['确认方案并开任务'], `exactly one solid primary at ${width}`)

    // The older v1 plan message has no plan data of its own: no「未知」-style placeholder.
    const old = page.locator('[data-message-id="cad-plan-v1"] article[data-pattern-card]')
    await old.waitFor({ state: 'attached', timeout: 5000 })
    for (const c of [card, old]) {
      const text = await c.innerText()
      assert.doesNotMatch(text, /未知|unknown|undefined|null/i, `no placeholder copy at ${width}: ${text}`)
    }
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t546-plan-actions: ok')
