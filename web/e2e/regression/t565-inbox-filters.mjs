// cadora: T-565 C2
// 公共收件箱保留原来的「全部 (N)」「需你拍板 (N)」「异常与卡住 (N)」入口，N 为该组的条目数；
// 当前项使用主色描边胶囊；触屏热区至少 44px，横滑不露滚动条，页面不横向溢出。
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const labels = ['全部', '需你拍板', '异常与卡住']

async function open(page) {
  await page.goto(`${base}/#/inbox`)
  await page.locator('.inbox-card').first().waitFor({ state: 'visible', timeout: 15000 })
  const filters = page.getByRole('group', { name: '筛选收件箱' })
  await filters.waitFor({ state: 'visible', timeout: 15000 })
  return filters
}

const browser = await chromium.launch()
try {
  for (const width of [390, 500, 768, 1280, 1440]) {
    const touch = width <= 768
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: touch })
    const filters = await open(page)
    const buttons = filters.getByRole('button')
    assert.ok(await buttons.count() >= labels.length, `${width}: retains the original filters`)

    const counts = []
    for (let i = 0; i < 3; i++) {
      const text = (await buttons.nth(i).innerText()).replace(/\s+/g, ' ').trim()
      const m = text.match(/^(.+?) \((\d+)\)(?:\s*含已处理)?$/)
      assert.ok(m, `${width}: filter ${i} reads "label (N)", got "${text}"`)
      assert.equal(m[1], labels[i], `${width}: filter ${i} label`)
      counts.push(Number(m[2]))
    }
    assert.equal(await buttons.nth(0).getAttribute('aria-pressed'), 'true', `${width}: 全部 selected first`)

    // N is the real number of cards in each group.
    const pendingCards = await page.locator('.inbox-card').count()
    for (const [i, id] of [[1, 'decisions'], [2, 'exceptions']]) {
      await buttons.nth(i).click()
      await expect(buttons.nth(i), `${width}: ${labels[i]} selected after click`).toHaveAttribute('aria-pressed', 'true')
      await expect(buttons.nth(0), `${width}: 全部 deselected`).toHaveAttribute('aria-pressed', 'false')
      // The chip updates before the data refresh commits the new URL filter.
      await expect(page).toHaveURL(`${base}/#/inbox?filter=${id}`, { timeout: 10_000 })
      const shown = page.locator(`section[aria-labelledby="inbox-group-${id}"] .inbox-card`)
      await expect(shown, `${width}: ${labels[i]} count matches its cards`).toHaveCount(counts[i], { timeout: 5_000 })
      await expect(page.locator('.inbox-card'), `${width}: ${labels[i]} shows only its own cards`).toHaveCount(counts[i], { timeout: 5_000 })
      assert.ok(counts[i] > 0, `${width}: demo data has ${labels[i]} items`)

      // Selected filter: primary border on capsule; the others keep neutral border. Wait out the color transition.
      const capsule = buttons.nth(i).locator('[data-ui-chip-capsule]')
      const otherCapsule = buttons.nth(0).locator('[data-ui-chip-capsule]')
      await capsule.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
      const style = await capsule.evaluate(el => {
        const s = getComputedStyle(el)
        const probe = document.createElement('span')
        probe.style.borderColor = 'var(--ui-border-primary)'
        document.body.append(probe)
        const primary = getComputedStyle(probe).borderTopColor
        probe.remove()
        return { color: s.borderTopColor, width: parseFloat(s.borderTopWidth), style: s.borderTopStyle, primary }
      })
      assert.ok(style.width >= 1 && style.style !== 'none', `${width}: selected filter has a capsule border`)
      assert.equal(style.color, style.primary, `${width}: capsule border is the indigo primary`)
      const other = await otherCapsule.evaluate(el => getComputedStyle(el).borderTopColor)
      assert.notEqual(other, style.primary, `${width}: unselected filter not bordered in indigo`)
    }
    await buttons.nth(0).click()
    assert.ok(counts[0] >= pendingCards, `${width}: 全部 counts at least every pending card`)
    assert.ok(counts[0] >= counts[1] + counts[2], `${width}: 全部 covers both groups`)

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    assert.equal(overflow, false, `${width}: no horizontal page overflow`)
    if (touch) {
      const row = await filters.evaluate(el => {
        const s = getComputedStyle(el)
        return { overflowX: s.overflowX, scrollbar: s.scrollbarWidth, right: el.getBoundingClientRect().right }
      })
      assert.match(row.overflowX, /auto|scroll/, `${width}: filter row scrolls sideways`)
      assert.equal(row.scrollbar, 'none', `${width}: filter row hides its scrollbar`)
      assert.ok(row.right <= width + 1, `${width}: filter row inside the viewport`)
      for (const chip of await buttons.all()) {
        const box = await chip.boundingBox()
        assert.ok(box && box.width >= 44 && box.height >= 44, `${width}: filter has a 44px touch target`)
      }
    }
    await page.close()
  }
  console.log('ok t565-inbox-filters')
} finally {
  await browser.close()
}
