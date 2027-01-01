// cadora: T-565 C3
// 公共收件箱按「等你拍板 N」「异常与卡住 N」两组展示；组标题是小号文字、不套全宽灰底横幅；
// 处理掉的条目离开待处理分组；「全部」里「已处理」排在所有待处理分组之后，不与待处理条目混排。
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const titles = ['等你拍板', '异常与卡住']

const browser = await chromium.launch()
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/inbox`)
    await page.locator('.inbox-group article').first().waitFor({ state: 'visible', timeout: 15000 })

    const groups = page.locator('section.inbox-group[aria-labelledby]')
    assert.equal(await groups.count(), 2, `${width}: two pending groups`)
    for (let i = 0; i < 2; i++) {
      const group = groups.nth(i)
      const heading = group.locator('h2')
      const text = (await heading.innerText()).replace(/\s+/g, ' ').trim()
      const m = text.match(/^(.+?) (\d+)$/)
      assert.ok(m, `${width}: group heading reads "title N", got "${text}"`)
      assert.equal(m[1], titles[i], `${width}: group ${i} title`)
      assert.equal(Number(m[2]), await group.locator('article').count(), `${width}: ${titles[i]} N equals its cards`)
      assert.ok(Number(m[2]) > 0, `${width}: demo data fills ${titles[i]}`)

      // Iris (#720, #723) sets group headings like entry titles; they still float on the canvas without a banner.
      const look = await heading.evaluate(el => {
        const transparent = node => { const bg = getComputedStyle(node).backgroundColor; return bg === 'transparent' || /rgba\(.*,\s*0\)$/.test(bg) }
        return { size: parseFloat(getComputedStyle(el).fontSize), bare: transparent(el) && transparent(el.closest('section')) }
      })
      assert.ok(look.size <= 14, `${width}: ${titles[i]} heading is small (${look.size}px)`)
      assert.ok(look.bare, `${width}: ${titles[i]} heading has no banner background`)
    }

    // Exceptions follow decisions on the page.
    const order = await page.evaluate(() => [...document.querySelectorAll('section.inbox-group h2')].map(h => h.textContent.replace(/\s*\d+\s*$/, '').trim()))
    assert.deepEqual(order.slice(0, 2), titles, `${width}: decisions first, exceptions second`)

    if (width === 1280) {
      // Handle one item from its detail pane: it leaves its group and sinks below every pending group.
      const decisions = groups.nth(0).locator('article')
      const before = await decisions.count()
      const entry = decisions.getByRole('button', { name: '标本草案应在同页确认' })
      await entry.click()
      await page.getByRole('complementary', { name: '事项详情' }).getByRole('button', { name: '确认通过' }).click()
      await expect(entry).toHaveCount(0)
      await expect(decisions).toHaveCount(before - 1)
      await expect(groups.nth(0).locator('h2')).toHaveText(new RegExp(`^等你拍板\\s*${before - 1}$`))
      await page.getByRole('tab', { name: /^全部 \d/ }).click()
      const handled = page.getByTestId('inbox-handled')
      const toggle = handled.getByRole('button', { name: /^已处理/ })
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
      await expect(handled).toContainText('标本草案应在同页确认')
      const layout = await page.evaluate(() => {
        const sections = [...document.querySelectorAll('.inbox-content section.inbox-group')]
        const last = sections.at(-1)
        return {
          handledLast: last.dataset.testid === 'inbox-handled',
          below: sections.slice(0, -1).every(s => s.getBoundingClientRect().bottom <= last.getBoundingClientRect().top + 1),
        }
      })
      assert.ok(layout.handledLast, 'handled section comes after every pending group')
      assert.ok(layout.below, 'handled section sits below the pending groups')
    }
    await page.close()
  }
  console.log('ok t565-inbox-groups')
} finally {
  await browser.close()
}
