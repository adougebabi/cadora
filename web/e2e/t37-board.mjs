// T-37 browser verification: C1-C6 across desktop (1280x820) and touch mobile (375x812), light & dark.
// Usage: node e2e/t37-board.mjs <baseURL> <outDir>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out] = process.argv.slice(2)
if (!base || !out) {
  console.error('usage: node e2e/t37-board.mjs <baseURL> <outDir>')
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

const laneIds = (page, lane) =>
  page.locator(`[data-lane-list="${lane}"] > li[data-task-id]`).evaluateAll((els) => els.map((el) => el.dataset.taskId))

const browser = await chromium.launch()

// ---------------- Desktop 1280x820 (light): C1, C2, C4, C5, C6 ----------------
{
  console.log('Desktop 1280x820 (light):')
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, colorScheme: 'light', deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail('desktop pageerror: ' + e.message))
  page.on('console', (m) => m.type() === 'error' && fail('desktop console error: ' + m.text()))

  await page.goto(`${base}/#/p/cc/group?tab=board`)
  await page.locator('[data-testid="kanban-board"]').waitFor()
  await page.screenshot({ path: `${out}/desktop-light-initial.png`, fullPage: true })

  // C6: desktop 3-column layout and zero horizontal overflow.
  const desktopLayout = await page.evaluate(() => {
    const lanes = ['ready', 'running', 'merge'].map((k) =>
      document.querySelector(`section[data-lane="${k}"]`).getBoundingClientRect(),
    )
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1
    return {
      overflow,
      sameRow: Math.abs(lanes[0].top - lanes[1].top) < 4 && Math.abs(lanes[1].top - lanes[2].top) < 4,
      orderedLeftToRight: lanes[0].left < lanes[1].left && lanes[1].left < lanes[2].left,
      widths: lanes.map((r) => Math.round(r.width)),
    }
  })
  check(!desktopLayout.overflow, 'C6 desktop: no horizontal overflow')
  check(
    desktopLayout.sameRow && desktopLayout.orderedLeftToRight,
    `C6 desktop: 3 lanes side-by-side (widths: ${desktopLayout.widths.join(', ')})`,
  )

  // C5: every card displays both priority and difficulty tags.
  const tagAudit = await page.locator('[data-testid="kanban-board"] li[data-task-id]').evaluateAll((cards) =>
    cards.map((c) => ({
      id: c.dataset.taskId,
      priority: c.querySelector('[data-tag="priority"]')?.textContent?.trim() ?? '',
      difficulty: c.querySelector('[data-tag="difficulty"]')?.textContent?.trim() ?? '',
    })),
  )
  check(
    tagAudit.length >= 8 &&
      tagAudit.every((t) => /(高|中|低)优先级/.test(t.priority) && /(高|中|低)难度/.test(t.difficulty)),
    `C5: all ${tagAudit.length} cards display priority & difficulty labels`,
  )

  // C2: running and merge cards have no drag handles and cannot be dragged.
  const lockedHandles = await page.locator('section[data-lane="running"] [data-drag-handle], section[data-lane="merge"] [data-drag-handle]').count()
  check(lockedHandles === 0, 'C2: running and merge lanes render zero drag handles')

  const runningBefore = await laneIds(page, 'running')
  const runningCardBox = await page.locator('[data-lane-list="running"] > li[data-task-id]').first().boundingBox()
  await page.mouse.move(runningCardBox.x + runningCardBox.width / 2, runningCardBox.y + runningCardBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(runningCardBox.x + runningCardBox.width / 2, runningCardBox.y + runningCardBox.height + 80, { steps: 8 })
  const dropSlotDuringRunning = await page.locator('[data-testid="drop-slot"]').count()
  await page.mouse.up()
  const runningAfter = await laneIds(page, 'running')
  check(dropSlotDuringRunning === 0 && JSON.stringify(runningBefore) === JSON.stringify(runningAfter), 'C2: dragging a running card does nothing')

  const mergeBefore = await laneIds(page, 'merge')
  const mergeCardBox = await page.locator('[data-lane-list="merge"] > li[data-task-id]').first().boundingBox()
  await page.mouse.move(mergeCardBox.x + mergeCardBox.width / 2, mergeCardBox.y + mergeCardBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(mergeCardBox.x + mergeCardBox.width / 2, mergeCardBox.y + mergeCardBox.height + 80, { steps: 8 })
  const dropSlotDuringMerge = await page.locator('[data-testid="drop-slot"]').count()
  await page.mouse.up()
  const mergeAfter = await laneIds(page, 'merge')
  check(dropSlotDuringMerge === 0 && JSON.stringify(mergeBefore) === JSON.stringify(mergeAfter), 'C2: dragging a merge card does nothing')

  // C1: drag last task in ready (T-16) to position 2 (index 1), verify drop-slot feedback, release and verify order persists.
  const readyBefore = await laneIds(page, 'ready')
  const draggedId = readyBefore[readyBefore.length - 1]
  const handleBox = await page.locator(`button[data-drag-handle][data-task-id="${draggedId}"]`).boundingBox()
  const secondCardBox = await page.locator('[data-lane-list="ready"] > li[data-task-id]').nth(1).boundingBox()

  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(secondCardBox.x + secondCardBox.width / 2, secondCardBox.y + secondCardBox.height / 2, { steps: 14 })
  await page.locator('[data-testid="drop-slot"]').waitFor({ timeout: 3000 })
  const slotText = (await page.locator('[data-testid="drop-slot"]').textContent())?.trim() ?? ''
  const ghostVisible = await page.locator('[data-testid="drag-ghost"]').isVisible()
  await page.screenshot({ path: `${out}/desktop-light-dragging.png` })
  await page.mouse.up()
  await page.waitForTimeout(300)

  const readyAfterDrag = await laneIds(page, 'ready')
  check(slotText === '放到第 2 位' && ghostVisible, `C1: drop-slot showed "${slotText}" and floating ghost visible`)
  check(readyAfterDrag[1] === draggedId, `C1: after drop, ${draggedId} is at position 2 (${readyAfterDrag.join(', ')})`)

  // C4: click pin button on last card in ready AND last card in merge -> moves each to front of its lane.
  const lastReadyId = readyAfterDrag[readyAfterDrag.length - 1]
  await page.locator(`li[data-task-id="${lastReadyId}"] button[data-pin-button]`).click()
  await page.waitForTimeout(250)
  const readyAfterPin = await laneIds(page, 'ready')
  check(readyAfterPin[0] === lastReadyId, `C4 ready: pinning ${lastReadyId} moved it to #1 (${readyAfterPin.join(', ')})`)

  const lastMergeId = mergeAfter[mergeAfter.length - 1]
  await page.locator(`li[data-task-id="${lastMergeId}"] button[data-pin-button]`).click()
  await page.waitForTimeout(250)
  const mergeAfterPin = await laneIds(page, 'merge')
  check(mergeAfterPin[0] === lastMergeId, `C4 merge: pinning ${lastMergeId} moved it to #1 (${mergeAfterPin.join(', ')})`)

  // Empty state check (project ael has 0 active tasks).
  await page.goto(`${base}/#/p/ael/group?tab=board`)
  await page.locator('[data-testid="kanban-board"]').waitFor()
  const emptyHeadings = await page.locator('[data-testid="kanban-board"] h4').allTextContents()
  check(
    emptyHeadings.includes('待开发没有任务') && emptyHeadings.includes('正在运行没有任务') && emptyHeadings.includes('待合并没有任务'),
    `empty state: all 3 empty lane headings shown (${emptyHeadings.join(' / ')})`,
  )
  await page.screenshot({ path: `${out}/desktop-light-empty.png`, fullPage: true })
  await ctx.close()
}

// ---------------- Desktop 1280x820 (dark): C6 ----------------
{
  console.log('Desktop 1280x820 (dark):')
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, colorScheme: 'dark', deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await page.goto(`${base}/#/p/cc/group?tab=board`)
  await page.locator('[data-testid="kanban-board"]').waitFor()
  await page.screenshot({ path: `${out}/desktop-dark.png`, fullPage: true })
  await ctx.close()
}

// ---------------- Mobile 375x812 touch (light): C3, C6 ----------------
{
  console.log('Mobile 375x812 touch (light):')
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 812 },
    colorScheme: 'light',
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail('mobile pageerror: ' + e.message))
  page.on('console', (m) => m.type() === 'error' && fail('mobile console error: ' + m.text()))

  await page.goto(`${base}/#/p/cc/group?tab=board`)
  await page.locator('[data-testid="kanban-board"]').waitFor()
  await page.screenshot({ path: `${out}/mobile-light-initial.png`, fullPage: true })

  // C6: 375px single column stacked, zero horizontal overflow, touch targets >= 44px.
  const mobileLayout = await page.evaluate(() => {
    const lanes = ['ready', 'running', 'merge'].map((k) =>
      document.querySelector(`section[data-lane="${k}"]`).getBoundingClientRect(),
    )
    const handle = document.querySelector('button[data-drag-handle]').getBoundingClientRect()
    const pin = document.querySelector('button[data-pin-button]').getBoundingClientRect()
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      stacked: lanes[0].bottom <= lanes[1].top + 1 && lanes[1].bottom <= lanes[2].top + 1,
      handleSize: [Math.round(handle.width), Math.round(handle.height)],
      pinSize: [Math.round(pin.width), Math.round(pin.height)],
    }
  })
  check(!mobileLayout.overflow, 'C6 mobile 375px: no horizontal overflow')
  check(mobileLayout.stacked, 'C6 mobile 375px: 3 lanes stacked vertically')
  check(
    mobileLayout.handleSize[0] >= 44 && mobileLayout.handleSize[1] >= 44 && mobileLayout.pinSize[1] >= 44,
    `C6/U-39 mobile touch targets: handle ${mobileLayout.handleSize.join('x')}, pin ${mobileLayout.pinSize.join('x')}`,
  )

  // C3a: touch swipe on page (starting directly on a drag handle!) scrolls without triggering drag.
  const cdp = await ctx.newCDPSession(page)
  const readyBeforeSwipe = await laneIds(page, 'ready')
  const firstHandleBox = await page.locator('button[data-drag-handle]').first().boundingBox()
  const sx = Math.round(firstHandleBox.x + firstHandleBox.width / 2)
  const sy = Math.round(firstHandleBox.y + firstHandleBox.height / 2)

  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy, id: 1 }] })
  for (let i = 1; i <= 8; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: sx, y: Math.max(40, sy - i * 32), id: 1 }],
    })
    await page.waitForTimeout(16)
  }
  const slotDuringSwipe = await page.locator('[data-testid="drop-slot"]').count()
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(200)
  const scrollAfterSwipe = await page.evaluate(() => window.scrollY)
  const readyAfterSwipe = await laneIds(page, 'ready')
  check(
    slotDuringSwipe === 0 && scrollAfterSwipe > 30 && JSON.stringify(readyBeforeSwipe) === JSON.stringify(readyAfterSwipe),
    `C3 swipe: page scrolled (scrollY=${Math.round(scrollAfterSwipe)}), no drag triggered`,
  )

  // Scroll back to top, then C3b: long-press handle (>=350ms) to drag 1st card to 2nd position.
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(150)

  const firstId = readyAfterSwipe[0]
  const hBox = await page.locator(`button[data-drag-handle][data-task-id="${firstId}"]`).boundingBox()
  const secondBox = await page.locator('[data-lane-list="ready"] > li[data-task-id]').nth(1).boundingBox()
  const hx = Math.round(hBox.x + hBox.width / 2)
  const hy = Math.round(hBox.y + hBox.height / 2)
  const ty = Math.round(secondBox.y + secondBox.height / 2)

  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: hx, y: hy, id: 2 }] })
  await page.waitForTimeout(420)
  const slotAfterHold = await page.locator('[data-testid="drop-slot"]').count()
  for (let i = 1; i <= 10; i += 1) {
    const curY = Math.round(hy + ((ty - hy) * i) / 10)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: hx, y: curY, id: 2 }] })
    await page.waitForTimeout(20)
  }
  const touchSlotText = (await page.locator('[data-testid="drop-slot"]').textContent())?.trim() ?? ''
  await page.screenshot({ path: `${out}/mobile-light-touch-dragging.png` })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(300)

  const readyAfterTouchDrag = await laneIds(page, 'ready')
  check(slotAfterHold === 1 && touchSlotText === '放到第 2 位', `C3 long-press: drag activated after hold, slot="${touchSlotText}"`)
  check(readyAfterTouchDrag[1] === firstId, `C3 long-press: ${firstId} moved to #2 (${readyAfterTouchDrag.join(', ')})`)

  await ctx.close()
}

// ---------------- Mobile 375x812 (dark): C6 ----------------
{
  console.log('Mobile 375x812 (dark):')
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 812 },
    colorScheme: 'dark',
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  })
  const page = await ctx.newPage()
  await page.goto(`${base}/#/p/cc/group?tab=board`)
  await page.locator('[data-testid="kanban-board"]').waitFor()
  await page.screenshot({ path: `${out}/mobile-dark.png`, fullPage: true })
  await ctx.close()
}

await browser.close()

if (problems.length) {
  console.error('\nFAILED:\n' + problems.map((p) => '- ' + p).join('\n'))
  process.exit(1)
}
console.log('\nALL T-37 CHECKS PASSED')
