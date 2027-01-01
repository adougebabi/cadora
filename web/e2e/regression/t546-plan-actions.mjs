// cadora: T-546 C4
// Plan card actions in the group chat: a plan that still has an open question cannot be confirmed from the card, a ready
// one offers 退回修改 and one solid 确认方案, and a superseded version only links to the latest plan.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/group`)
    const blocked = page.locator('[data-message-id="cad-plan-ready"]')
    const card = blocked.locator('article')
    await expect(card.getByRole('region', { name: '需要你确认' })).toBeVisible({ timeout: 15_000 })
    await expect(card.getByText(/v2 · 待拍板/)).toBeVisible()
    await expect(card.getByRole('link', { name: /^确认方案/ })).toHaveCount(0)
    await expect(card.getByRole('link', { name: '消息摘录后端技术方案' })).toHaveAttribute('href', /\/p\/cadora\/task\/T-60#technical-plan$/)
    await expect(card.getByText('收藏数据迁移需验证')).toBeVisible()
    await expect(card.getByRole('link', { name: '验收标准 4 项' })).toBeVisible()
    assert.doesNotMatch(await card.innerText(), /未知|unknown|undefined|null/i, `no placeholder copy at ${width}`)

    const ready = page.locator('[data-message-id="cad-plan-archive"] article')
    await expect(ready.getByText(/确认后创建\s*1\s*个任务/)).toBeVisible()
    await expect(ready.getByRole('link', { name: '退回修改', exact: true })).toHaveAttribute('href', /\/p\/cadora\/task\/T-61#plan-feedback$/)
    await expect(ready.getByRole('link', { name: '确认方案', exact: true })).toHaveAttribute('href', /\/p\/cadora\/task\/T-61#plan-approve$/)
    // Only one solid (filled with the primary colour) action on the card.
    const solid = await ready.evaluate(el => {
      const probe = el.appendChild(document.createElement('span'))
      probe.style.color = 'var(--ui-primary)'
      const primary = getComputedStyle(probe).color
      probe.remove()
      return [...el.querySelectorAll('a, button')].filter(x => getComputedStyle(x).backgroundColor === primary).map(x => x.textContent.trim())
    })
    assert.deepEqual(solid, ['确认方案'], `exactly one solid primary at ${width}`)

    // In this preview the same message points at v1 while the task already has v2.
    await page.goto(`${base}/?plan=historical#/p/cadora/group`)
    await expect(blocked.getByText('方案 v1 已由 v2 替代')).toBeVisible({ timeout: 15_000 })
    await expect(blocked.getByRole('link', { name: '最新方案' })).toHaveAttribute('href', /\/p\/cadora\/task\/T-60#technical-plan$/)
    await expect(blocked.getByRole('link', { name: /确认方案|退回修改/ })).toHaveCount(0)
    await expect(blocked.getByRole('radio')).toHaveCount(0)
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t546-plan-actions: ok')
