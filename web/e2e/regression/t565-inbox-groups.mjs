// cadora: T-565 C3
// 公共收件箱按「需你拍板 / 确认 (N)」「异常与卡住 (N)」两组展示；组标题是小号轻字重文字、不套全宽灰底横幅；
// 处理掉的条目沉到「已处理」，排在所有待处理分组之后，不与待处理条目混排。
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const titles = ['需你拍板 / 确认', '异常与卡住']

const browser = await chromium.launch()
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/inbox`)
    await page.locator('.inbox-card').first().waitFor({ state: 'visible', timeout: 15000 })

    const groups = page.locator('section.inbox-group[aria-labelledby]')
    assert.equal(await groups.count(), 2, `${width}: two pending groups`)
    for (let i = 0; i < 2; i++) {
      const group = groups.nth(i)
      const heading = group.locator('h2')
      const text = (await heading.innerText()).replace(/\s+/g, ' ').trim()
      const m = text.match(/^(.+?) \((\d+)\)$/)
      assert.ok(m, `${width}: group heading reads "title (N)", got "${text}"`)
      assert.equal(m[1], titles[i], `${width}: group ${i} title`)
      assert.equal(Number(m[2]), await group.locator('.inbox-card').count(), `${width}: ${titles[i]} N equals its cards`)
      assert.ok(Number(m[2]) > 0, `${width}: demo data fills ${titles[i]}`)

      // Small, light heading floating on the canvas: no banner background, smaller than card titles.
      const look = await heading.evaluate(el => {
        const s = getComputedStyle(el)
        const card = el.closest('section').querySelector('.inbox-card-title')
        const transparent = node => { const bg = getComputedStyle(node).backgroundColor; return bg === 'transparent' || /rgba\(.*,\s*0\)$/.test(bg) }
        return {
          size: parseFloat(s.fontSize), weight: Number(s.fontWeight),
          cardSize: card ? parseFloat(getComputedStyle(card).fontSize) : 99,
          bare: transparent(el) && transparent(el.closest('section')),
        }
      })
      assert.ok(look.size <= 14, `${width}: ${titles[i]} heading is small (${look.size}px)`)
      assert.ok(look.size < look.cardSize, `${width}: ${titles[i]} heading smaller than card titles`)
      assert.ok(look.weight <= 500, `${width}: ${titles[i]} heading light weight (${look.weight})`)
      assert.ok(look.bare, `${width}: ${titles[i]} heading has no banner background`)
    }

    // Exceptions follow decisions on the page.
    const order = await page.evaluate(() => [...document.querySelectorAll('section.inbox-group h2')].map(h => h.textContent.replace(/\s*\(\d+\)\s*$/, '').trim()))
    assert.deepEqual(order.slice(0, 2), titles, `${width}: decisions first, exceptions second`)

    if (width === 1280) {
      // Handle one item: it leaves its group and sinks below every pending group.
      const decisions = groups.nth(0)
      const before = await decisions.locator('.inbox-card').count()
      const card = decisions.locator('.inbox-card').filter({ has: page.getByRole('button', { name: '确认通过' }) }).first()
      const title = (await card.locator('.inbox-card-title').innerText()).trim()
      await card.getByRole('button', { name: '确认通过' }).click()
      const handled = page.getByTestId('inbox-handled')
      await handled.waitFor({ state: 'visible', timeout: 15000 })
      await page.waitForFunction(n => document.querySelectorAll('section[aria-labelledby="inbox-group-decisions"] .inbox-card').length === n, before - 1, { timeout: 15000 })
      assert.match((await page.locator('#inbox-group-decisions').innerText()).replace(/\s+/g, ' '), new RegExp(`\\(${before - 1}\\)`), 'decisions count drops after handling')
      assert.ok((await handled.innerText()).includes(title), 'handled item listed under 已处理')
      const layout = await page.evaluate(() => {
        const sections = [...document.querySelectorAll('.inbox-content section.inbox-group')]
        const last = sections.at(-1)
        return {
          handledLast: last?.dataset.testid === 'inbox-handled',
          handledHasCards: !!last?.querySelector('.inbox-card'),
          below: sections.slice(0, -1).every(s => s.getBoundingClientRect().bottom <= last.getBoundingClientRect().top + 1),
        }
      })
      assert.ok(layout.handledLast, 'handled section comes after every pending group')
      assert.ok(layout.below, 'handled section sits below the pending groups')
      assert.equal(layout.handledHasCards, false, 'handled entries are not pending cards')
      const pendingTitles = await page.locator('section[aria-labelledby] .inbox-card-title').allInnerTexts()
      assert.ok(!pendingTitles.map(t => t.trim()).includes(title), 'handled item no longer among pending cards')
    }
    await page.close()
  }
  console.log('ok t565-inbox-groups')
} finally {
  await browser.close()
}
