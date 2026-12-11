// T-46 browser verification: restored five-column board, in-lane drag that survives reload, locked lanes,
// mobile horizontal scroll and touch safety. Takes the 375 / 768 screenshots for the task.
// Usage (mock preview): node e2e/t46-board.mjs <baseURL> <outDir>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out] = process.argv.slice(2)
if (!base || !out) {
  console.error('usage: node e2e/t46-board.mjs <baseURL> <outDir>')
  process.exit(1)
}
fs.mkdirSync(out, { recursive: true })

const problems = []
const ok = (msg) => console.log('  ✔ ' + msg)
const fail = (msg) => {
  problems.push(msg)
  console.log('  ✖ ' + msg)
}
const check = (cond, msg) => (cond ? ok(msg) : fail(msg))

const LANES = ['todo', 'design', 'doing', 'merge', 'done']
const TITLES = ['待办', '设计', '进行中', '合并', '完成']
const LOCKED = ['doing', 'merge', 'done']
const boardURL = `${base}/#/p/cc/group?tab=board`

const laneIds = (page, lane) =>
  page.locator(`[data-lane-list="${lane}"] > li[data-task-id]`).evaluateAll((els) => els.map((el) => el.dataset.taskId))

// [page scrollY, app scroller scrollTop, board scrollLeft]
const scrollState = (page) =>
  page.evaluate(() => {
    const row = document.querySelector('[data-testid="kanban-board"]')
    let el = row.parentElement
    while (el && el !== document.documentElement) {
      const oy = getComputedStyle(el).overflowY
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) break
      el = el.parentElement
    }
    return [Math.round(window.scrollY), Math.round(el && el !== document.documentElement ? el.scrollTop : 0), Math.round(row.scrollLeft)]
  })

async function openBoard(page) {
  await page.goto(boardURL)
  await page.locator('[data-testid="kanban-board"] li[data-task-id]').first().waitFor()
}

async function checkColumns(page, label) {
  const titles = await page.locator('[data-testid="kanban-board"] > section h3').allTextContents()
  check(JSON.stringify(titles) === JSON.stringify(TITLES), `C1 ${label}: columns ${titles.join(' / ')}`)
  const lockedControls = await page
    .locator(LOCKED.map((l) => `section[data-lane="${l}"] [data-drag-handle], section[data-lane="${l}"] [data-pin-button]`).join(', '))
    .count()
  check(lockedControls === 0, `C3 ${label}: doing / merge / done render no drag handle or pin`)
}

async function mouseDrag(page, lane, fromId, toIndex) {
  const handle = await page.locator(`button[data-drag-handle][data-task-id="${fromId}"]`).boundingBox()
  const target = await page.locator(`[data-lane-list="${lane}"] > li[data-task-id]`).nth(toIndex).boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 4, { steps: 14 })
  await page.locator('[data-testid="drop-slot"]').waitFor({ timeout: 3000 })
  await page.mouse.up()
  await page.waitForTimeout(400)
}

const browser = await chromium.launch()

// ---------------- Desktop 1440 (mouse): C1, C2 (with reload), C3 ----------------
{
  console.log('Desktop 1440x900:')
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail('desktop pageerror: ' + e.message))
  await openBoard(page)
  await checkColumns(page, '1440')

  const layout = await page.evaluate((lanes) => {
    const rects = lanes.map((k) => document.querySelector(`section[data-lane="${k}"]`).getBoundingClientRect())
    const row = document.querySelector('[data-testid="kanban-board"]')
    return {
      sameRow: rects.every((r) => Math.abs(r.top - rects[0].top) < 2),
      fits: row.scrollWidth <= row.clientWidth + 1,
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }
  }, LANES)
  check(layout.sameRow && !layout.pageOverflow, 'C1 1440: five columns in one row, any extra width scrolls inside the board')

  // C3: dragging a locked card does nothing.
  const doingBefore = await laneIds(page, 'doing')
  const card = await page.locator('[data-lane-list="doing"] > li[data-task-id]').first().boundingBox()
  await page.mouse.move(card.x + card.width / 2, card.y + 10)
  await page.mouse.down()
  await page.mouse.move(card.x + card.width / 2, card.y + card.height + 80, { steps: 8 })
  const slotDuringLocked = await page.locator('[data-testid="drop-slot"]').count()
  await page.mouse.up()
  check(slotDuringLocked === 0 && JSON.stringify(doingBefore) === JSON.stringify(await laneIds(page, 'doing')), 'C3: dragging a doing card does nothing')

  // C2: todo lane — last card to #2.
  const todoBefore = await laneIds(page, 'todo')
  const moved = todoBefore[todoBefore.length - 1]
  await mouseDrag(page, 'todo', moved, 1)
  const todoAfter = await laneIds(page, 'todo')
  check(todoAfter[1] === moved, `C2 todo: ${moved} moved to #2 (${todoAfter.join(', ')})`)

  // C2: design lane — last card to #1.
  const designBefore = await laneIds(page, 'design')
  const movedDesign = designBefore[designBefore.length - 1]
  await mouseDrag(page, 'design', movedDesign, 0)
  const designAfter = await laneIds(page, 'design')
  check(designAfter[0] === movedDesign, `C2 design: ${movedDesign} moved to #1 (${designAfter.join(', ')})`)

  // Cross-lane drop cancels.
  const doingSnap = await laneIds(page, 'doing')
  const h = await page.locator(`button[data-drag-handle][data-task-id="${todoAfter[0]}"]`).boundingBox()
  const doingLane = await page.locator('section[data-lane="doing"]').boundingBox()
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(doingLane.x + doingLane.width / 2, doingLane.y + 120, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  check(
    JSON.stringify(await laneIds(page, 'todo')) === JSON.stringify(todoAfter) && JSON.stringify(await laneIds(page, 'doing')) === JSON.stringify(doingSnap),
    'C2: dropping in another column cancels',
  )

  // Reload keeps the saved order.
  await page.reload()
  await page.locator('[data-testid="kanban-board"] li[data-task-id]').first().waitFor()
  const todoReload = await laneIds(page, 'todo')
  const designReload = await laneIds(page, 'design')
  check(JSON.stringify(todoReload) === JSON.stringify(todoAfter), `C2 reload: todo order kept (${todoReload.join(', ')})`)
  check(JSON.stringify(designReload) === JSON.stringify(designAfter), `C2 reload: design order kept (${designReload.join(', ')})`)

  // Pin in design lane.
  const lastDesign = designReload[designReload.length - 1]
  await page.locator(`li[data-task-id="${lastDesign}"] button[data-pin-button]`).click()
  await page.waitForTimeout(400)
  check((await laneIds(page, 'design'))[0] === lastDesign, `pin: ${lastDesign} moved to top of design`)

  await page.screenshot({ path: `${out}/board-1440.png`, fullPage: true })
  await ctx.close()
}

// ---------------- Wide desktop 1920: all five columns fit ----------------
{
  console.log('Desktop 1920x1080:')
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } })
  const page = await ctx.newPage()
  await openBoard(page)
  const fits = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="kanban-board"]')
    return row.scrollWidth <= row.clientWidth + 1
  })
  check(fits, 'C1 1920: five columns fit without scrolling')
  await ctx.close()
}

// ---------------- Narrow touch widths: C1, C3, C4, C5 ----------------
for (const width of [375, 768]) {
  console.log(`Touch ${width}px:`)
  const ctx = await browser.newContext({
    viewport: { width, height: width === 375 ? 812 : 1024 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail(`${width} pageerror: ` + e.message))
  await openBoard(page)
  await checkColumns(page, String(width))

  const layout = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="kanban-board"]')
    const handle = document.querySelector('button[data-drag-handle]').getBoundingClientRect()
    const pin = document.querySelector('button[data-pin-button]').getBoundingClientRect()
    return {
      rowScrolls: row.scrollWidth > row.clientWidth + 1 && getComputedStyle(row).overflowX === 'auto',
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      handle: [Math.round(handle.width), Math.round(handle.height)],
      pin: [Math.round(pin.width), Math.round(pin.height)],
    }
  })
  check(layout.rowScrolls && !layout.pageOverflow, `C4 ${width}: columns scroll horizontally inside the board, no page overflow`)
  check(
    layout.handle[0] >= 44 && layout.handle[1] >= 44 && layout.pin[1] >= 44,
    `C4 ${width}: handle ${layout.handle.join('x')}, pin ${layout.pin.join('x')} (>= 44px)`,
  )
  await page.screenshot({ path: `${out}/board-${width}.png`, fullPage: true })

  const cdp = await ctx.newCDPSession(page)
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })

  // A swipe that starts on a handle scrolls and never starts a drag.
  const todoBefore = await laneIds(page, 'todo')
  const swipeStart = await scrollState(page)
  const hb = await page.locator('button[data-drag-handle]').first().boundingBox()
  const sx = Math.round(hb.x + hb.width / 2)
  const sy = Math.round(hb.y + hb.height / 2)
  await touch('touchStart', [{ x: sx, y: sy, id: 1 }])
  for (let i = 1; i <= 8; i += 1) {
    await touch('touchMove', [{ x: sx, y: Math.max(20, sy - i * 30), id: 1 }])
    await page.waitForTimeout(16)
  }
  const slotDuringSwipe = await page.locator('[data-testid="drop-slot"]').count()
  await touch('touchEnd', [])
  await page.waitForTimeout(250)
  const swipeEnd = await scrollState(page)
  check(
    slotDuringSwipe === 0 && JSON.stringify(todoBefore) === JSON.stringify(await laneIds(page, 'todo')),
    `C4 ${width}: quick swipe on a handle scrolls the page (${swipeStart[0] + swipeStart[1]} → ${swipeEnd[0] + swipeEnd[1]}) and does not start a drag`,
  )

  // A horizontal swipe on the board scrolls the columns, not the page.
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.locator('[data-lane-list="todo"] > li[data-task-id]').nth(1).scrollIntoViewIfNeeded()
  const midCard = await page.locator('[data-lane-list="todo"] > li[data-task-id]').nth(1).boundingBox()
  const hx = Math.round(Math.min(width - 30, midCard.x + midCard.width - 20))
  const hy = Math.round(midCard.y + midCard.height / 2)
  await touch('touchStart', [{ x: hx, y: hy, id: 3 }])
  for (let i = 1; i <= 10; i += 1) {
    await touch('touchMove', [{ x: Math.max(5, hx - i * 25), y: hy, id: 3 }])
    await page.waitForTimeout(16)
  }
  await touch('touchEnd', [])
  await page.waitForTimeout(400)
  const scrolled = await page.evaluate(() => ({
    row: document.querySelector('[data-testid="kanban-board"]').scrollLeft,
    pageX: window.scrollX,
  }))
  check(scrolled.row > 40 && scrolled.pageX === 0, `C4 ${width}: horizontal swipe scrolled the board (${Math.round(scrolled.row)}px), page stayed`)
  await page.screenshot({ path: `${out}/board-${width}-scrolled.png` })
  await page.evaluate(() => {
    document.querySelector('[data-testid="kanban-board"]').scrollLeft = 0
  })
  // Let the fling and snap settle before the next gesture.
  await page.waitForTimeout(1200)

  // Long press then drag: the drag does not scroll the page.
  const ids = await laneIds(page, 'todo')
  const firstId = ids[0]
  await page.locator('section[data-lane="todo"] h3').scrollIntoViewIfNeeded()
  const h = await page.locator(`button[data-drag-handle][data-task-id="${firstId}"]`).boundingBox()
  const second = await page.locator('[data-lane-list="todo"] > li[data-task-id]').nth(1).boundingBox()
  const px = Math.round(h.x + h.width / 2)
  const py = Math.round(h.y + h.height / 2)
  const ty = Math.round(second.y + second.height * 0.75)
  const scrollBefore = await scrollState(page)
  await touch('touchStart', [{ x: px, y: py, id: 2 }])
  await page.waitForTimeout(420)
  const lifted = await page.locator('[data-testid="drop-slot"]').count()
  for (let i = 1; i <= 10; i += 1) {
    await touch('touchMove', [{ x: px, y: Math.round(py + ((ty - py) * i) / 10), id: 2 }])
    await page.waitForTimeout(20)
  }
  const slotText = (await page.locator('[data-testid="drop-slot"]').textContent())?.trim() ?? ''
  if (width === 375) await page.screenshot({ path: `${out}/board-375-dragging.png` })
  const scrollDuring = await scrollState(page)
  await touch('touchEnd', [])
  await page.waitForTimeout(400)
  const after = await laneIds(page, 'todo')
  check(lifted === 1 && slotText === '放到第 2 位', `C4 ${width}: long press lifts the card (slot "${slotText}")`)
  check(after[1] === firstId, `C2 ${width}: touch drag moved ${firstId} to #2 (${after.join(', ')})`)
  check(
    JSON.stringify(scrollBefore) === JSON.stringify(scrollDuring),
    `C4 ${width}: page and board did not scroll during the drag (${scrollBefore.join(',')} → ${scrollDuring.join(',')})`,
  )

  await ctx.close()
}

await browser.close()

if (problems.length) {
  console.error('\nFAILED:\n' + problems.map((p) => '- ' + p).join('\n'))
  process.exit(1)
}
console.log('\nALL T-46 CHECKS PASSED')
