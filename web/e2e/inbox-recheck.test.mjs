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

const filterRow = page => page.getByRole('group', { name: '筛选收件箱' })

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

test('C2: 其他通知 and 已处理 are fully visible or the single-line row shows a scroll cue', async () => {
  for (const width of [390, 500, 768]) {
    const page = await open(width)
    const row = filterRow(page)
    const chips = row.getByRole('button')
    const tops = await chips.evaluateAll(list => list.map(chip => Math.round(chip.getBoundingClientRect().top)))
    assert.equal(new Set(tops).size, 1, `${width}: filters stay on one line`)
    const state = await row.evaluate(group => {
      const view = group.getBoundingClientRect()
      const chipsOut = [...group.querySelectorAll('button')].filter(chip => /^(其他通知|已处理)/.test(chip.textContent))
        .map(chip => { const r = chip.getBoundingClientRect(); return { name: chip.textContent, clipped: r.left < view.left - 1 || r.right > view.right + 1 } })
      // A cue is anything painted at the row's right edge that is not a filter: an overlay element, a gradient pseudo-element or a visible scrollbar.
      const holder = group.parentElement
      const overlays = [...holder.querySelectorAll('*')].filter(el => !group.contains(el) && el !== group).filter(el => {
        const r = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return r.width >= 16 && r.height > 0 && Math.abs(r.right - view.right) <= 2 && style.visibility !== 'hidden' && Number(style.opacity) > 0
      })
      const after = getComputedStyle(holder, '::after')
      const pseudo = after.content !== 'none' && /gradient/.test(after.backgroundImage) && parseFloat(after.width) >= 16
      const scrollbar = group.offsetHeight - group.clientHeight > 0
      const scrollable = /auto|scroll/.test(getComputedStyle(group).overflowX) && group.scrollWidth > group.clientWidth
      return { chipsOut, cue: overlays.length > 0 || pseudo || scrollbar, scrollable }
    })
    assert.equal(state.chipsOut.length, 2, `${width}: both 其他通知 and 已处理 exist`)
    if (state.chipsOut.some(chip => chip.clipped)) {
      assert.ok(state.scrollable, `${width}: clipped filters can be scrolled to`)
      assert.ok(state.cue, `${width}: clipped filters come with a visible right-edge scroll cue`)
      await row.evaluate(group => { group.scrollLeft = group.scrollWidth })
      for (const name of [/^其他通知/, /^已处理/]) await expect(row.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
    }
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

test('C4: status bars are straight inset bars with rounded ends, the same in every group', async () => {
  for (const width of [390, 768, 1280]) {
    const page = await open(width, 900)
    const toggle = page.getByTestId('inbox-notices').getByRole('button', { name: /^其他通知/ })
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    const bars = await page.locator('.inbox-content .inbox-group').evaluateAll(sections => sections.flatMap(section =>
      [...section.querySelectorAll('.inbox-card, .inbox-history > li')].map(host => {
        const bar = getComputedStyle(host, '::before')
        const box = host.getBoundingClientRect()
        return {
          group: section.querySelector('h2').textContent.replace(/\s*\(\d+\)\s*$/, '').trim(),
          width: parseFloat(bar.width), height: parseFloat(bar.height), hostHeight: box.height,
          top: parseFloat(bar.top), bottom: parseFloat(bar.bottom),
          radius: [bar.borderTopLeftRadius, bar.borderTopRightRadius, bar.borderBottomLeftRadius, bar.borderBottomRightRadius].map(parseFloat),
          hostRadius: parseFloat(getComputedStyle(host).borderTopLeftRadius),
        }
      })))
    assert.ok(new Set(bars.map(b => b.group)).size >= 4, `${width}: bars checked in every group`)
    for (const b of bars) {
      assert.ok(b.width > 0 && b.width <= 4, `${width} ${b.group}: thin bar`)
      // Inset: it stops short of the card's rounded corners instead of bending around them.
      assert.ok(b.top >= Math.min(8, b.hostRadius / 2) && b.bottom >= Math.min(8, b.hostRadius / 2) && b.height < b.hostHeight, `${width} ${b.group}: inset straight bar`)
      assert.ok(b.radius.every(r => r >= b.width / 2 - 0.01), `${width} ${b.group}: both ends rounded (${b.radius})`)
    }
    const shapes = new Set(bars.map(b => `${b.width}|${Math.min(b.radius[0], b.width / 2)}|${b.top}`))
    assert.equal(shapes.size, 1, `${width}: every group draws the bar the same way`)
    await page.close()
  }
})

test('C5: on PC the content is capped at the reading width and centred', async () => {
  for (const width of [1280, 1440, 1920]) {
    const page = await open(width, 900)
    const m = await page.locator('main').evaluate(main => {
      const area = main.getBoundingClientRect()
      const cards = [...main.querySelectorAll('.inbox-card')].map(c => c.getBoundingClientRect())
      const reading = getComputedStyle(document.documentElement).getPropertyValue('--ui-card-w-wide')
      const chips = main.querySelector('[role="group"]').getBoundingClientRect()
      return { left: area.left, right: area.left + main.clientWidth, cards: cards.map(c => [c.left, c.right, c.width]), reading: parseFloat(reading), chipsLeft: chips.left }
    })
    assert.ok(m.reading > 0, 'reading width token is defined')
    for (const [left, right, w] of m.cards) {
      assert.ok(w <= m.reading + 0.5, `${width}: card ${w}px wider than the ${m.reading}px reading container`)
      assert.ok(Math.abs((left - m.left) - (m.right - right)) <= 2, `${width}: cards are centred in the content area`)
    }
    assert.ok(new Set(m.cards.map(([l, , w]) => `${Math.round(l)}|${Math.round(w)}`)).size === 1, `${width}: all cards share the reading container`)
    assert.ok(Math.abs(m.chipsLeft - m.cards[0][0]) <= 1, `${width}: filters line up with the reading container`)
    await page.close()
  }
})

test('C6: PC has the 其他通知 and 已处理 filters and 已处理 has real demo entries', async () => {
  for (const width of [1280, 1440]) {
    const page = await open(width, 900)
    const row = filterRow(page)
    for (const [name, testId] of [[/^其他通知 \((\d+)\)$/, 'inbox-notices'], [/^已处理 \((\d+)\)$/, 'inbox-handled']]) {
      const chip = row.getByRole('button', { name })
      await expect(chip).toBeVisible()
      const count = Number((await chip.innerText()).match(/\((\d+)\)/)[1])
      assert.ok(count > 0, `${width}: ${name} is not empty`)
      await chip.click()
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      const section = page.getByTestId(testId)
      await expect(section).toBeVisible()
      await expect(section.locator('li')).toHaveCount(count)
      await expect(section.locator('li').first()).toBeVisible()
      await expect(page.locator('.inbox-content section.inbox-group')).toHaveCount(1)
    }
    await page.close()
  }
})
