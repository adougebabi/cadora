// T-131 design result card in the project group: height ≤ ~300px at 1280, phone + desktop thumbnails,
// 「查看全部 N 张」expands and collapses, decision buttons visible without scrolling, older version folded to one line,
// no horizontal overflow at 375. Screenshots at 375 / 1280 in light and dark.
// usage: node e2e/design-card.mjs <base-url> <out-dir>   (run against VITE_DATA=mock)
import { chromium } from '@playwright/test'
const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
const problems = []
const check = (ok, msg) => { if (!ok) problems.push(msg) }
for (const theme of ['light', 'dark']) {
  for (const w of [375, 1280]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 2, hasTouch: w === 375, isMobile: w === 375, colorScheme: theme })
    await ctx.addInitScript((t) => localStorage.setItem('theme', t), theme)
    const page = await ctx.newPage()
    page.on('pageerror', (e) => problems.push(e.message))
    await page.goto(`${base}/#/p/cc/group`)
    const tag = `${theme}@${w}`
    const card = page.locator('[role=log] article').filter({ hasText: '打开可点的预览' }).filter({ hasText: '确认通过' })
    await card.waitFor()
    await page.waitForTimeout(1200)
    await card.scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    const box = await card.boundingBox()
    if (w === 1280) check(box.height <= 310, `${tag}: card height ${Math.round(box.height)}px`)
    console.log(`${tag}: card height ${Math.round(box.height)}px`)
    check(await card.getByRole('button', { name: /手机/ }).count() === 1, `${tag}: no phone thumbnail`)
    check(await card.getByRole('button', { name: /桌面/ }).count() === 1, `${tag}: no desktop thumbnail`)
    // decision buttons sit above the preview row
    const approve = await card.getByRole('button', { name: '确认通过' }).boundingBox()
    const changes = await card.getByRole('button', { name: '提修改意见' }).boundingBox()
    const prev = await card.getByRole('button', { name: '打开可点的预览' }).boundingBox()
    check(approve && changes && approve.y < prev.y && changes.y < prev.y, `${tag}: decision buttons not at the top`)
    const overflow = await card.evaluate((a) => {
      const log = document.querySelector('[role=log]').getBoundingClientRect()
      const r = a.getBoundingClientRect()
      const bad = [...a.querySelectorAll('img, button')].filter((el) => el.getBoundingClientRect().right > r.right + 0.5).length
      return { out: r.right > log.right + 0.5 || a.scrollWidth > a.clientWidth + 1 || bad > 0, page: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    })
    check(!overflow.out && overflow.page <= 0, `${tag}: horizontal overflow ${JSON.stringify(overflow)}`)
    // older version folded to one line
    const old = page.locator('[role=log] article').filter({ hasText: '第 1 版' })
    const oldBox = await old.boundingBox()
    check(oldBox.height <= 50, `${tag}: old version not folded (${Math.round(oldBox.height)}px)`)
    await card.screenshot({ path: `${out}/card-${theme}-${w}.png` })
    await page.screenshot({ path: `${out}/group-${theme}-${w}.png` })
    // all screenshots, then back; the reader scrolling in between keeps it open
    await card.getByRole('button', { name: '查看全部 10 张' }).click()
    await page.waitForTimeout(300)
    await page.mouse.wheel(0, -200)
    await page.waitForTimeout(300)
    const tiles = await card.getByRole('button', { name: /^查看 .* 截图$/ }).count()
    check(tiles === 10, `${tag}: expanded shows ${tiles} screenshots`)
    await card.getByRole('button', { name: '收起截图' }).last().click()
    await page.waitForTimeout(200)
    const back = (await card.boundingBox()).height
    check(Math.abs(back - box.height) < 2, `${tag}: did not return to collapsed (${Math.round(back)}px)`)
    await old.getByRole('button').last().click()
    await page.waitForTimeout(200)
    await old.screenshot({ path: `${out}/old-${theme}-${w}-open.png` })
    // tall screenshot last, in a viewport tall enough to hold the expanded card
    await page.setViewportSize({ width: w, height: 2400 })
    await page.waitForTimeout(300)
    await card.getByRole('button', { name: '查看全部 10 张' }).click()
    await page.waitForTimeout(300)
    await card.screenshot({ path: `${out}/card-${theme}-${w}-all.png` })
    await ctx.close()
  }
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'no problems')
