// cadora: T-616 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 560 }, hasTouch: true })
  await page.goto(`${base}/#/p/cadora/group`)
  await expect(page.locator('[data-message-id]').first()).toBeVisible()

  // Scroll the underlying page first so we can verify it stays locked when the sheet scrolls.
  const mainBefore = await page.evaluate(() => {
    const main = document.querySelector('main')
    if (!main) return 0
    main.scrollTop = 120
    return main.scrollTop
  })

  await page.getByRole('button', { name: '更多' }).click()
  await page.getByRole('menuitem', { name: '成员' }).click()

  const sheet = page.locator('[data-slot="sheet-content"]')
  await expect(sheet).toBeVisible()
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))

  const title = sheet.locator('[data-slot="sheet-title"]')
  const desc = sheet.locator('[data-slot="sheet-description"]')
  const close = sheet.locator('[data-slot="sheet-close"]')
  const list = sheet.locator('ul')

  await expect(title).toBeVisible()
  await expect(desc).toBeVisible()
  await expect(close).toBeVisible()

  const closeBoxBefore = await close.boundingBox()
  assert.ok(closeBoxBefore && closeBoxBefore.width >= 44 && closeBoxBefore.height >= 44,
    `close button touch target should be >=44px, got ${closeBoxBefore?.width}x${closeBoxBefore?.height}`)

  const styles = await sheet.evaluate((el) => {
    const ul = el.querySelector('ul')
    const sheetStyle = getComputedStyle(el)
    const ulStyle = ul ? getComputedStyle(ul) : null
    return {
      sheetOverflowY: sheetStyle.overflowY,
      sheetScrollH: el.scrollHeight,
      sheetClientH: el.clientHeight,
      ulOverflowY: ulStyle?.overflowY,
      ulOverscrollY: ulStyle?.overscrollBehaviorY,
      ulScrollH: ul?.scrollHeight ?? 0,
      ulClientH: ul?.clientHeight ?? 0,
    }
  })

  assert.ok(styles.sheetOverflowY === 'hidden' || styles.sheetOverflowY === 'clip',
    `sheet itself must not scroll, got overflow-y: ${styles.sheetOverflowY}`)
  assert.ok(styles.sheetScrollH <= styles.sheetClientH + 1,
    `sheet scrollHeight (${styles.sheetScrollH}) should not exceed clientHeight (${styles.sheetClientH})`)
  assert.ok(styles.ulOverflowY === 'auto' || styles.ulOverflowY === 'scroll',
    `bot list must be scrollable, got overflow-y: ${styles.ulOverflowY}`)
  assert.equal(styles.ulOverscrollY, 'contain', 'bot list should contain overscroll')
  assert.ok(styles.ulScrollH > styles.ulClientH,
    `bot list should overflow at 390x560 (${styles.ulScrollH} <= ${styles.ulClientH})`)

  const titleBefore = await title.boundingBox()
  const descBefore = await desc.boundingBox()

  // Attempt to scroll both the sheet container and the bot list to the bottom.
  await sheet.evaluate((el) => { el.scrollTop = 300 })
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await page.mouse.move(195, 360)
  await page.mouse.wheel(0, 240)

  const after = await sheet.evaluate((el) => {
    const ul = el.querySelector('ul')
    const main = document.querySelector('main')
    return {
      sheetScrollTop: el.scrollTop,
      ulScrollTop: ul?.scrollTop ?? 0,
      mainScrollTop: main?.scrollTop ?? 0,
      windowScrollY: window.scrollY,
    }
  })

  assert.equal(after.sheetScrollTop, 0, 'sheet container itself must not scroll')
  assert.ok(after.ulScrollTop > 0, 'bot list should scroll')
  assert.equal(after.mainScrollTop, mainBefore, 'underlying <main> must not scroll')
  assert.equal(after.windowScrollY, 0, 'window must not scroll')

  const titleAfter = await title.boundingBox()
  const descAfter = await desc.boundingBox()
  const closeBoxAfter = await close.boundingBox()

  assert.ok(Math.abs(titleAfter.y - titleBefore.y) < 1,
    `title moved on scroll: ${titleBefore.y} -> ${titleAfter.y}`)
  assert.ok(Math.abs(descAfter.y - descBefore.y) < 1,
    `subtitle moved on scroll: ${descBefore.y} -> ${descAfter.y}`)
  assert.ok(Math.abs(closeBoxAfter.y - closeBoxBefore.y) < 1,
    `close button moved on scroll: ${closeBoxBefore.y} -> ${closeBoxAfter.y}`)

  const sheetBox = await sheet.boundingBox()
  const lastBotBox = await list.locator('li').last().boundingBox()
  assert.ok(lastBotBox && sheetBox, 'last bot item and sheet bounding boxes should exist')
  assert.ok(lastBotBox.y + lastBotBox.height <= sheetBox.y + sheetBox.height,
    `last bot status line clipped: item bottom ${lastBotBox.y + lastBotBox.height} > sheet bottom ${sheetBox.y + sheetBox.height}`)

  console.log('ok t616-member-sheet-scroll')
} finally {
  await browser.close()
}
