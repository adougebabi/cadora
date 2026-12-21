// cadora: T-546 C4
// Plan card action area: a secondary action and one solid primary beside the task count.
// An older plan keeps its summary and cannot be approved from the group card.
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
    assert.match(await footer.innerText(), /确认后自动创建\s*3\s*个开发任务/, `development task count at ${width}`)

    const back = card.getByRole('link', { name: '退回修改', exact: true })
    const rewrite = footer.getByRole('button', { name: '按这个重写', exact: true })
    const approve = footer.getByRole('link', { name: '确认方案并开任务', exact: true })
    assert.equal(await back.count(), 1)
    assert.equal(await approve.count(), 1)
    assert.match(await back.getAttribute('href'), /\/p\/cadora\/task\/T-60#plan-feedback$/)
    assert.match(await approve.getAttribute('href'), /\/p\/cadora\/task\/T-60#plan-approve$/)
    const [r, a] = [await rewrite.boundingBox(), await approve.boundingBox()]
    assert.ok(Math.abs(r.height - a.height) < 0.5, `buttons same height at ${width}: ${r.height} vs ${a.height}`)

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

    assert.doesNotMatch(await card.innerText(), /未知|unknown|undefined|null/i, `no placeholder copy at ${width}`)
    // In this preview, the same message points at v1 while the task detail still has v2.
    await page.goto(`${base}/?plan=historical#/p/cadora/group`)
    await card.getByText('历史方案', { exact: true }).waitFor({ state: 'visible', timeout: 15000 })
    const historical = await card.innerText()
    assert.match(historical, /新增消息摘录表和接口。/)
    assert.match(historical, /这条历史消息仅保留了方案摘要。/)
    assert.doesNotMatch(historical, /收藏数据迁移|未知|unknown|undefined|null/i, `only v1 content at ${width}`)
    assert.equal(await footer.count(), 0, `historical plan has no approval or return actions at ${width}`)
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t546-plan-actions: ok')
