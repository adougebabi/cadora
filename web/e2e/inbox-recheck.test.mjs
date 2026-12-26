// cadora: T-614 C1 C2 C3 C4 C5 C6
// 收件箱复检：吸顶区高度、筛选行可见与横滑提示、操作区左对齐、色条两端收口、桌面内容区最大宽度、桌面筛选入口与已处理条目。
// 运行：BASE_URL_PREVIEW=http://127.0.0.1:4173 node --test web/e2e/inbox-recheck.test.mjs
//   或：node --test web/e2e/inbox-recheck.test.mjs -- http://127.0.0.1:4173
import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv.at(-1)).replace(/\/$/, '')
assert.match(base, /^https?:\/\//, 'pass the mock preview URL via BASE_URL_PREVIEW')

const browser = await chromium.launch()
test.after(() => browser.close())

async function open(width, height = 844, insets) {
  const phone = width < 1024
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: phone, reducedMotion: 'reduce' })
  if (insets) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: insets[0], bottom: insets[1], left: 0, right: 0 } })
  }
  await page.goto(`${base}/#/inbox`)
  await expect(page.locator('.inbox-card').first()).toBeVisible()
  return page
}

const filterRow = page => page.getByRole('tablist', { name: '筛选收件箱' })

test('C1: on phones the sticky title + filter rows stay within 12% of the visible viewport', async () => {
  // Safe-area insets (notch / home indicator) belong to the system, not to the sticky rows or the visible page.
  for (const [width, height, insets] of [[390, 844, [47, 34]], [390, 844], [375, 812, [44, 34]], [500, 844], [360, 740, [24, 0]]]) {
    const page = await open(width, height, insets)
    const { rows } = await page.locator('.inbox-top').evaluate(el => ({
      rows: el.getBoundingClientRect().height - (parseFloat(getComputedStyle(el.querySelector('header')).paddingTop) || 0),
    }))
    const visible = height - (insets?.[0] ?? 0) - (insets?.[1] ?? 0)
    assert.ok(rows / visible <= 0.12, `${width}x${height}: ${rows.toFixed(1)}px / ${visible}px = ${(100 * rows / visible).toFixed(1)}%`)
    await page.close()
  }
})

test('C2: the three tabs (待处理 / 已处理 / 全部) are fully visible on one line', async () => {
  for (const width of [390, 500, 768]) {
    const page = await open(width)
    const row = filterRow(page)
    const tabs = row.getByRole('tab')
    await expect(tabs).toHaveCount(3)
    const tops = await tabs.evaluateAll(list => list.map(tab => Math.round(tab.getBoundingClientRect().top)))
    assert.equal(new Set(tops).size, 1, `${width}: tabs stay on one line`)
    for (const name of [/^待处理/, /^已处理/, /^全部/]) await expect(row.getByRole('tab', { name })).toBeInViewport({ ratio: 1 })
    await page.close()
  }
})

test('C3: pending card actions start at the content edge, sized to their labels, at most 32px tall', async () => {
  for (const width of [390, 500, 768]) {
    const page = await open(width)
    const cards = page.locator('section[aria-labelledby] .inbox-card')
    const n = await cards.count()
    assert.ok(n > 0)
    for (let i = 0; i < n; i++) {
      const m = await cards.nth(i).evaluate(card => {
        const title = card.querySelector('.inbox-card-title').getBoundingClientRect()
        const buttons = [...card.querySelectorAll('.inbox-card-actions button')].map(b => b.getBoundingClientRect())
        const cardBox = card.getBoundingClientRect()
        return { titleLeft: title.left, cardWidth: cardBox.width, buttons: buttons.map(b => ({ left: b.left, width: b.width, height: b.height })) }
      })
      if (!m.buttons.length) continue
      const first = Math.min(...m.buttons.map(b => b.left))
      assert.ok(Math.abs(first - m.titleLeft) <= 2, `${width} card ${i}: actions start at the title's left edge (${first} vs ${m.titleLeft})`)
      for (const b of m.buttons) {
        assert.ok(b.height <= 32, `${width} card ${i}: button height ${b.height} ≤ 32`)
        assert.ok(b.width < m.cardWidth / 2, `${width} card ${i}: button sized to its label, not stretched`)
      }
    }
    await page.close()
  }
})

test('C4 (Cadora Iris): no accent bar; cards lead with the owner avatar and a status word', async () => {
  for (const width of [390, 1280]) {
    const page = await open(width, 900)
    const cards = await page.locator('.inbox-content .inbox-card[data-mode="list"]').evaluateAll(list => list.map(card => ({
      bar: getComputedStyle(card, '::before').content,
      lead: !!card.querySelector(':scope > .inbox-card-avatar > *'),
      status: card.querySelector('.inbox-status')?.textContent.trim() ?? '',
    })))
    assert.ok(cards.length > 0)
    for (const card of cards) {
      assert.ok(card.bar === 'none' || card.bar === 'normal', `${width}: no accent bar`)
      assert.ok(card.lead, `${width}: the card starts with the owner's avatar (or the kind icon)`)
      assert.ok(card.status, `${width}: the state is written out, not only coloured`)
    }
    await page.close()
  }
})

test('C5: on PC the content is capped at the reading width and centred', async () => {
  for (const width of [1280, 1440, 1920]) {
    const page = await open(width, 900)
    const m = await page.locator('main').evaluate(main => {
      const area = main.getBoundingClientRect()
      const cards = [...main.querySelectorAll('.inbox-list .inbox-card, .inbox-content .inbox-card')].map(c => c.getBoundingClientRect())
      const reading = getComputedStyle(document.documentElement).getPropertyValue('--ui-card-w-wide')
      const chips = main.querySelector('[role="tab"]').getBoundingClientRect()
      const heading = main.querySelector('.inbox-group > h2')
      // Cadora Iris: tabs line up with the group titles' text; the cards sit 12px wider than that text.
      const textLeft = heading.getBoundingClientRect().left + parseFloat(getComputedStyle(heading).paddingLeft)
      return { left: area.left, right: area.left + main.clientWidth, cards: cards.map(c => [c.left, c.right, c.width]), reading: parseFloat(reading), chipsLeft: chips.left, textLeft }
    })
    assert.ok(m.reading > 0, 'reading width token is defined')
    const split = await page.locator('.inbox-page[data-split]').count()
    for (const [left, right, w] of m.cards) {
      assert.ok(w <= m.reading + 0.5, `${width}: card ${w}px wider than the ${m.reading}px reading container`)
      // From 1280px the list sits in the left column of the split view (Cadora Iris), not centred.
      if (!split) assert.ok(Math.abs((left - m.left) - (m.right - right)) <= 2, `${width}: cards are centred in the content area`)
    }
    assert.ok(new Set(m.cards.map(([l, , w]) => `${Math.round(l)}|${Math.round(w)}`)).size === 1, `${width}: all cards share the reading container`)
    assert.ok(Math.abs(m.chipsLeft - m.textLeft) <= 1, `${width}: filters line up with the group titles`)
    await page.close()
  }
})

test('C6: PC reaches 已处理 from its tab and it has real demo entries', async () => {
  for (const width of [1280, 1440]) {
    const page = await open(width, 900)
    const tab = filterRow(page).getByRole('tab', { name: /^已处理/ })
    const count = Number((await tab.getAttribute('aria-label')).match(/(\d+)$/)[1])
    assert.ok(count > 0, `${width}: 已处理 is not empty`)
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    const section = page.getByTestId('inbox-handled')
    await expect(section).toBeVisible()
    await expect(section.locator('li')).toHaveCount(count)
    await expect(page.locator('.inbox-content section.inbox-group')).toHaveCount(1)
    await page.close()
  }
})
