// cadora: T-749 C1
// cadora: T-749 C2
// 手机宽度（375 / 390 / 500 / 768）打开公共收件箱，「已处理」填满 30 条（mock: ?inbox=long-history），滚到列表底部：
//  C1：最后一张卡片（文字行与按钮）的 bottom 不大于底部悬浮导航的 top，也不被滚动容器裁掉。
//  C2：内容与导航之间的横向接缝（元素 border-top/border-bottom、分隔线、滚动容器的裁切边）不与任何卡片的文字行或按钮相交。
//      I-245 里那条线是 <main> 的底部裁切边：它停在悬浮导航上方几像素处，列表接近底部时把卡片文字从中间切断。
//      所以接缝检查在滚到底之后，再沿最后一屏逐步往回滚一遍（即用户滚到底的过程）。
// 768 下收件箱按设计不显示底部导航（inbox.css 的 768 专用规则），此档用视口底边代替导航 top，并打印说明。
// 用法：node web/e2e/regression/t749-inbox-bottom-seam.mjs <预览地址>
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const WIDTHS = [375, 390, 500, 768]
const HEIGHT = 844
// 接缝检查往回滚的范围与步长：覆盖最后一屏里卡片文字经过导航上沿的每个位置。
const APPROACH_SPAN = 240
const APPROACH_STEP = 4

const failures = []
const unverified = []
let verified = 0

function fail(width, message) {
  failures.push(`${width}px: ${message}`)
}

/** Runs in the page: geometry of the bottom of the inbox at the current scroll position. */
function measure() {
  const vh = window.innerHeight
  const main = document.querySelector('main')
  const nav = document.querySelector('nav[aria-label="主导航"]')
  const navStyle = nav && getComputedStyle(nav)
  const navShown = !!nav && navStyle.display !== 'none' && navStyle.visibility !== 'hidden' && nav.getBoundingClientRect().height > 0
  const mainRect = main.getBoundingClientRect()
  const describe = el => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (el.getAttribute('aria-label') ? `[aria-label="${el.getAttribute('aria-label')}"]` : '')
  }
  const visible = el => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return false
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const s = getComputedStyle(node)
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false
    }
    return true
  }

  // Content boxes: every text line and every button of the visible inbox cards.
  // 768 renders 已处理 as list rows (ListRow) instead of .inbox-card; both count as cards.
  const cards = [...main.querySelectorAll('.inbox-card, .inbox-history > li:not(:has(.inbox-card))')].filter(visible)
  const content = []
  for (const card of cards) {
    const label = (card.textContent || '').trim().slice(0, 24)
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || !visible(node.parentElement)) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const r of range.getClientRects()) {
        if (r.width > 0 && r.height > 0) content.push({ kind: 'text', card: label, text: node.textContent.trim().slice(0, 16), top: r.top, bottom: r.bottom, left: r.left, right: r.right })
      }
    }
    for (const button of card.querySelectorAll('button, a[href], [role="button"]')) {
      if (!visible(button)) continue
      const r = button.getBoundingClientRect()
      content.push({ kind: 'button', card: label, text: (button.textContent || '').trim().slice(0, 16), top: r.top, bottom: r.bottom, left: r.left, right: r.right })
    }
  }
  let last = null
  for (const card of cards) {
    const r = card.getBoundingClientRect()
    if (!last || r.bottom > last.bottom) last = { el: describe(card), text: (card.textContent || '').trim().slice(0, 24), top: r.top, bottom: r.bottom }
  }
  const lastContentBottom = last ? Math.max(...content.filter(c => c.card === last.text).map(c => c.bottom), -Infinity) : null

  // Horizontal seams in the lower half of the screen, outside the floating nav itself.
  const seams = []
  const band = vh / 2
  const painted = color => color && color !== 'transparent' && !/rgba?\([^)]*,\s*0\)$/.test(color)
  for (const el of document.querySelectorAll('body *')) {
    if (nav && (el === nav || nav.contains(el))) continue
    if (!visible(el)) continue
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const edges = []
    if (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && painted(s.borderTopColor)) edges.push({ y: r.top, edge: 'border-top' })
    if (parseFloat(s.borderBottomWidth) > 0 && s.borderBottomStyle !== 'none' && painted(s.borderBottomColor)) edges.push({ y: r.bottom, edge: 'border-bottom' })
    if (el.matches('hr, [role="separator"], [data-slot="separator"]') && r.width > r.height) edges.push({ y: r.top, edge: 'separator' })
    // A clipping container that ends above the screen edge cuts its content off at a visible straight line.
    const clips = /(auto|scroll|hidden|clip)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1
    if (clips && r.bottom < vh - 1) edges.push({ y: r.bottom, edge: 'clip-edge (overflow-y:' + s.overflowY + ')' })
    for (const { y, edge } of edges) {
      if (y < band || y > vh) continue
      seams.push({ el: describe(el), edge, y, left: r.left, right: r.right })
    }
  }
  const hits = []
  for (const seam of seams) {
    for (const c of content) {
      if (seam.y > c.top + 1 && seam.y < c.bottom - 1 && seam.right > c.left && seam.left < c.right) {
        hits.push({ seam, content: c })
        break
      }
    }
  }
  return {
    vh,
    navShown,
    navTop: navShown ? nav.getBoundingClientRect().top : null,
    mainBottom: mainRect.bottom,
    scrollTop: main.scrollTop,
    maxScroll: main.scrollHeight - main.clientHeight,
    scrollHeight: main.scrollHeight,
    clientHeight: main.clientHeight,
    cardCount: cards.length,
    last,
    lastContentBottom,
    contentCount: content.length,
    hits: hits.slice(0, 3),
  }
}

async function scrollMain(page, offsetFromBottom) {
  await page.evaluate(offset => {
    const main = document.querySelector('main')
    main.scrollTop = Math.max(0, main.scrollHeight - main.clientHeight - offset)
  }, offsetFromBottom)
  // Two frames so sticky/fixed layers settle after the scroll.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

const browser = await chromium.launch()
try {
  for (const width of WIDTHS) {
    const context = await browser.newContext({
      viewport: { width, height: HEIGHT },
      hasTouch: true,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    try {
      const page = await context.newPage()
      await page.goto(`${base}/#/inbox?inbox=long-history`)
      try {
        await page.locator('main .inbox-card').first().waitFor({ state: 'visible', timeout: 20_000 })
      } catch {
        fail(width, '没命中收件箱卡片 main .inbox-card（20s 内未出现）')
        continue
      }
      const toggle = page.locator('[data-testid="inbox-handled"] .inbox-history-toggle')
      if (await toggle.count() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()

      // Wait until the list really scrolls: at least two screens of content, and the scroller has stopped growing.
      let ready = null
      for (let i = 0; i < 40; i++) {
        await scrollMain(page, 0)
        const m = await page.evaluate(measure)
        if (m.scrollHeight >= 2 * m.clientHeight && Math.abs(m.scrollTop - m.maxScroll) <= 1 && ready && ready.scrollHeight === m.scrollHeight) {
          ready = m
          break
        }
        ready = m
        await page.waitForTimeout(150)
      }
      if (!ready || ready.scrollHeight < 2 * ready.clientHeight) {
        unverified.push(`${width}px: 列表不够长，滚不到两屏（scrollHeight=${ready?.scrollHeight}，clientHeight=${ready?.clientHeight}，卡片 ${ready?.cardCount} 张），场景没造出来，C1/C2 判未验证`)
        continue
      }
      if (Math.abs(ready.scrollTop - ready.maxScroll) > 1) {
        unverified.push(`${width}px: main 没滚到底（scrollTop=${ready.scrollTop}，max=${ready.maxScroll}），C1/C2 判未验证`)
        continue
      }

      const bottom = ready
      if (!bottom.last) {
        fail(width, '滚到底后没命中可见的卡片（.inbox-card 或 .inbox-history > li）')
        continue
      }
      if (bottom.lastContentBottom === -Infinity) {
        fail(width, `最后一张卡片 ${bottom.last.el}「${bottom.last.text}」里没命中可见的文字行或按钮`)
        continue
      }
      let navTop = bottom.navTop
      if (!bottom.navShown) {
        if (width === 768) {
          console.log(`768px: 底部悬浮导航 nav[aria-label="主导航"] 在收件箱按设计隐藏，用视口底边 ${bottom.vh} 作为导航 top`)
          navTop = bottom.vh
        } else {
          fail(width, '没命中可见的底部悬浮导航 nav[aria-label="主导航"]')
          continue
        }
      }
      verified++
      const contentBottom = Math.max(bottom.last.bottom, bottom.lastContentBottom)
      console.log(`${width}px: 卡片 ${bottom.cardCount} 张，最后一张「${bottom.last.text}」bottom=${contentBottom.toFixed(1)}，导航 top=${navTop.toFixed(1)}，main bottom=${bottom.mainBottom.toFixed(1)}`)

      // C1: the last card (text and buttons) ends above the floating nav and inside the scroller.
      if (contentBottom > navTop + 0.5) {
        fail(width, `C1 最后一张卡片 ${bottom.last.el}「${bottom.last.text}」bottom=${contentBottom.toFixed(1)} 压到底部导航 top=${navTop.toFixed(1)}`)
      }
      if (contentBottom > bottom.mainBottom + 0.5) {
        fail(width, `C1 最后一张卡片 ${bottom.last.el}「${bottom.last.text}」bottom=${contentBottom.toFixed(1)} 被 main 裁掉（main bottom=${bottom.mainBottom.toFixed(1)}）`)
      }

      // C2: no horizontal seam crosses card text or buttons, at the bottom and on the way down to it.
      const reported = new Set()
      for (let offset = 0; offset <= Math.min(APPROACH_SPAN, bottom.maxScroll); offset += APPROACH_STEP) {
        await scrollMain(page, offset)
        const m = offset === 0 ? bottom : await page.evaluate(measure)
        for (const { seam, content } of m.hits) {
          const key = `${seam.el}|${seam.edge}`
          if (reported.has(key)) continue
          reported.add(key)
          fail(width, `C2 横向接缝 ${seam.el} 的 ${seam.edge}（y=${seam.y.toFixed(1)}，x=${seam.left.toFixed(0)}–${seam.right.toFixed(0)}）`
            + ` 切过卡片「${content.card}」的${content.kind === 'text' ? '文字' : '按钮'}「${content.text}」`
            + `（${content.top.toFixed(1)}–${content.bottom.toFixed(1)}），距列表底部 ${offset}px`)
        }
      }
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}

for (const line of unverified) console.log(`未验证 ${line}`)
if (failures.length) {
  console.error(`t749-inbox-bottom-seam 失败：\n${failures.join('\n')}`)
  process.exit(1)
}
if (!verified) {
  console.error('t749-inbox-bottom-seam：四档宽度都没造出可滚到底的列表，没有任何一档得到验证')
  process.exit(1)
}
console.log(`t749-inbox-bottom-seam 通过（${verified} 档已验证${unverified.length ? `，${unverified.length} 档未验证` : ''}）`)
