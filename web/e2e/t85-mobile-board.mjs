// T-85 board and filter bar on phones: verifies C1-C6 and saves 375 / 768 / 1440 screenshots.
// Build with VITE_DATA=mock, then run: node web/e2e/t85-mobile-board.mjs <screenshot-dir>
import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })

const problems = []
const check = (cond, msg) => {
  console.log(`  ${cond ? '✔' : '✖'} ${msg}`)
  if (!cond) problems.push(msg)
}
const laneIds = (page, lane) =>
  page.locator(`[data-lane-list="${lane}"] > li[data-task-id]`).evaluateAll((els) => els.map((el) => el.dataset.taskId))

// WCAG contrast of an element's text against the nearest opaque background.
function contrastOf(sel) {
  const parse = (c) => {
    const probe = document.createElement('canvas').getContext('2d')
    probe.fillStyle = c
    probe.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const el = document.querySelector(sel)
  const style = getComputedStyle(el)
  const fg = parse(style.color)
  const opacity = Number(style.opacity)
  let bgEl = el
  let bg = [0, 0, 0, 0]
  while (bgEl && bg[3] < 1) {
    bg = parse(getComputedStyle(bgEl).backgroundColor)
    bgEl = bgEl.parentElement
  }
  const mixed = fg.slice(0, 3).map((v, i) => v * fg[3] * opacity + bg[i] * (1 - fg[3] * opacity))
  const [a, b] = [lum(mixed), lum(bg)].sort((x, y) => y - x)
  return (a + 0.05) / (b + 0.05)
}

const browser = await chromium.launch()

for (const width of [375, 768, 1440]) {
  const mobile = width <= 768
  for (const theme of ['light', 'dark']) {
    console.log(`${width}px ${theme}:`)
    const ctx = await browser.newContext({
      viewport: { width, height: mobile ? 812 : 900 },
      deviceScaleFactor: 2,
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => check(false, `pageerror: ${e.message}`))
    await page.route(`${origin}/**`, async (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname.startsWith('/api/')) return route.abort()
      await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
    })
    await page.goto(`${origin}/#/p/cc/group?tab=board`)
    await page.evaluate((t) => {
      localStorage.removeItem('cadora.board.lanes.v1')
      localStorage.setItem('theme', t)
    }, theme)
    await page.reload()
    await page.locator('[data-testid="kanban-board"] section[data-lane]').first().waitFor()
    await page.evaluate((t) => document.documentElement.classList.toggle('dark', t === 'dark'), theme)

    // C3: every filter row is one line, scrolls sideways instead of wrapping, and never overflows the page.
    const filterLayout = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.filter-row')]
      return {
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        rows: rows.map((row) => {
          const chips = [...row.querySelectorAll('[data-pattern-label="chip"]')]
          const tops = new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top)))
          const cs = getComputedStyle(row)
          return {
            id: row.dataset.testid,
            lines: tops.size,
            wrapped: chips.some((c) => c.getClientRects().length > 1 || c.getBoundingClientRect().height > 46),
            scrolls: cs.overflowX === 'auto' && cs.flexWrap === 'nowrap',
            overflowing: row.scrollWidth > row.clientWidth + 1,
          }
        }),
      }
    })
    check(!filterLayout.pageOverflow, 'no horizontal page overflow')
    for (const r of filterLayout.rows) {
      check(r.lines === 1 && !r.wrapped && r.scrolls, `C3 ${r.id}: one line, nowrap, scrollable (overflowing=${r.overflowing})`)
    }

    // C4: the selected chip is primary-filled, the others are not.
    const chipColors = await page.evaluate(() => {
      const primary = getComputedStyle(document.documentElement).getPropertyValue('--ui-primary').trim()
      const probe = document.createElement('div')
      probe.style.background = primary
      document.body.append(probe)
      const primaryBg = getComputedStyle(probe).backgroundColor
      probe.remove()
      const chips = [...document.querySelectorAll('[data-testid="status-filters"] [data-pattern-label="chip"]')]
      return chips.map((c) => ({ pressed: c.getAttribute('aria-pressed') === 'true', primary: getComputedStyle(c).backgroundColor === primaryBg }))
    })
    check(
      chipColors.filter((c) => c.pressed).every((c) => c.primary) && chipColors.filter((c) => !c.pressed).every((c) => !c.primary),
      'C4 selected filter chip uses the primary fill, unselected ones do not',
    )
    // C5: counts, including "(0)", stay readable on both selected and unselected chips.
    const counts = await page.evaluate(
      (fn) => {
        const contrast = new Function(`return (${fn})`)()
        const els = [...document.querySelectorAll('[data-testid="status-filters"] [data-testid^="status-filter-count-"]')]
        return els.map((el, i) => {
          el.dataset.probe = String(i)
          return { text: el.textContent, ratio: Math.round(contrast(`[data-probe="${i}"]`) * 100) / 100 }
        })
      },
      contrastOf.toString(),
    )
    check(counts.every((c) => c.ratio >= 4.5), `C5 counts readable: ${counts.map((c) => `${c.text}=${c.ratio}`).join(' ')}`)

    const switcherVisible = await page.locator('[data-testid="lane-switcher"]').isVisible()
    if (!mobile) {
      const cols = await page.evaluate(() => {
        const lanes = [...document.querySelectorAll('[data-testid="kanban-board"] > section')]
        return new Set(lanes.map((l) => Math.round(l.getBoundingClientRect().top))).size === 1 ? lanes.length : 0
      })
      check(!switcherVisible, 'lane switcher hidden on wide screens')
      if (width === 1440) check(cols >= 2, `desktop keeps ${cols} lanes side by side`)
      if (out) await page.screenshot({ path: join(out, `t85-board-${theme}-${width}.png`) })
      await ctx.close()
      continue
    }

    // C1: one lane fills the board width; only that lane is in view.
    check(switcherVisible, 'C1 lane switcher shown at 375')
    const single = await page.evaluate(() => {
      const row = document.querySelector('[data-testid="kanban-board"]')
      const rr = row.getBoundingClientRect()
      const inView = [...row.querySelectorAll(':scope > section')].filter((s) => {
        const r = s.getBoundingClientRect()
        return r.right > rr.left + 4 && r.left < rr.right - 4
      })
      return { inView: inView.length, width: Math.round(inView[0].getBoundingClientRect().width), row: Math.round(rr.width) }
    })
    check(single.inView === 1 && single.width >= single.row - 32, `C1 single column (${single.width}px of ${single.row}px)`)
    if (out && theme === 'light') await page.screenshot({ path: join(out, `t85-board-${theme}-375.png`) })

    // C1/C2: tapping a tab switches the lane; the bar shows its name and count.
    const tabs = page.locator('[data-testid="lane-switcher"] [role="tab"]')
    const tabCount = await tabs.count()
    const target = tabs.nth(tabCount - 1)
    const targetLane = await target.getAttribute('data-lane-tab')
    await target.tap()
    await page.waitForTimeout(700)
    const afterTap = await page.evaluate((lane) => {
      const row = document.querySelector('[data-testid="kanban-board"]')
      const sec = row.querySelector(`section[data-lane="${lane}"]`)
      const tab = document.querySelector(`[data-lane-tab="${lane}"]`)
      const count = sec.querySelectorAll('[data-lane-list] > li[data-task-id]').length
      const sr = sec.getBoundingClientRect()
      const rr = row.getBoundingClientRect()
      const tr = tab.getBoundingClientRect()
      return {
        inView: sr.left >= rr.left - 2 && sr.right <= rr.right + 2,
        selected: tab.getAttribute('aria-selected'),
        text: tab.textContent,
        count,
        tabVisible: tr.left >= 0 && tr.right <= document.documentElement.clientWidth && tr.top >= 0,
      }
    }, targetLane)
    check(afterTap.inView && afterTap.selected === 'true', `C1 tapping "${afterTap.text}" shows lane ${targetLane}`)
    check(afterTap.tabVisible && afterTap.text.includes(String(afterTap.count)), `C2 tab "${afterTap.text}" shows name and count ${afterTap.count}`)

    // C1: swiping the board moves back to the first lane and the tab follows.
    await page.locator('[data-lane-tab="todo"]').tap()
    await page.waitForTimeout(700)
    const cdp = await ctx.newCDPSession(page)
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })
    const box = await page.locator('section[data-lane="todo"] header').boundingBox()
    const y = Math.round(box.y + box.height / 2)
    await touch('touchStart', [{ x: 330, y, id: 1 }])
    for (let i = 1; i <= 10; i += 1) {
      await touch('touchMove', [{ x: 330 - i * 28, y, id: 1 }])
      await page.waitForTimeout(16)
    }
    await touch('touchEnd', [])
    await page.waitForTimeout(900)
    const swiped = await page.evaluate(() => document.querySelector('[data-testid="lane-switcher"] [aria-selected="true"]')?.dataset.laneTab)
    check(swiped && swiped !== 'todo', `C1 swipe left moved to lane ${swiped}; tab followed`)
    if (out && theme === 'dark') await page.screenshot({ path: join(out, `t85-board-${theme}-375-swiped.png`) })
    await page.locator('[data-lane-tab="todo"]').tap()
    await page.waitForTimeout(900)

    // C6: long-press drag reorders inside the lane, pin moves a card to the top.
    const ids = await laneIds(page, 'todo')
    if (ids.length < 2) {
      check(false, `C6 need ≥2 todo cards in mock data, got ${ids.length}`)
    } else {
      // Drag the second card above the first: both points stay on screen at 375x812.
      const movingId = ids[1]
      await page.evaluate(() => {
        // Put the lane top just below the sticky switcher so the drag stays clear of the auto-scroll edges.
        let el = document.querySelector('[data-testid="kanban-board"]')
        while (el && !(getComputedStyle(el).overflowY === 'auto' && el.scrollHeight > el.clientHeight)) el = el.parentElement
        if (el) el.scrollTop = 0
        window.scrollTo(0, 0)
      })
      await page.waitForTimeout(300)
      const h = await page.locator(`button[data-drag-handle][data-task-id="${movingId}"]`).boundingBox()
      const first = await page.locator('[data-lane-list="todo"] > li[data-task-id]').first().boundingBox()
      const px = Math.round(h.x + h.width / 2)
      const py = Math.round(h.y + h.height / 2)
      const ty = Math.round(first.y + first.height * 0.25)
      await touch('touchStart', [{ x: px, y: py, id: 2 }])
      await page.waitForTimeout(420)
      for (let i = 1; i <= 10; i += 1) {
        await touch('touchMove', [{ x: px, y: Math.round(py + ((ty - py) * i) / 10), id: 2 }])
        await page.waitForTimeout(20)
      }
      const slot = (await page.locator('[data-testid="drop-slot"]').textContent().catch(() => ''))?.trim()
      if (out && theme === 'light') await page.screenshot({ path: join(out, 't85-board-light-375-dragging.png') })
      await touch('touchEnd', [])
      await page.waitForTimeout(500)
      const after = await laneIds(page, 'todo')
      check(after[0] === movingId, `C6 long-press drag moved ${movingId} to #1 (slot "${slot}"; ${after.slice(0, 3).join(', ')})`)
      const last = after[after.length - 1]
      await page.locator(`li[data-task-id="${last}"] button[data-pin-button]`).tap()
      await page.waitForTimeout(500)
      check((await laneIds(page, 'todo'))[0] === last, `C6 pin moved ${last} to the top`)
    }
    await ctx.close()
  }
}

await browser.close()
if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nall checks passed')
