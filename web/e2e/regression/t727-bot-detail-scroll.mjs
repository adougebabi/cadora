// cadora: T-727 C1
// cadora: T-727 C2
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

for (const [width, height] of [[375, 667], [390, 667], [500, 667], [768, 667]]) {
  test(`C1/C2 手机端 Bot 详情弹窗内容区唯一纵向滚动且可滚到底 · ${width}`, async () => {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    try {
      await page.goto(`${base}/#/p/cadora/group`)
      await expect(page.locator('[data-message-id]').first()).toBeVisible()

      const mainBefore = await page.evaluate(() => {
        const main = document.querySelector('main')
        if (!main) return 0
        main.scrollTop = 100
        return main.scrollTop
      })

      // The avatar opens the member's profile; 配置成员 there opens the bot detail.
      await page.locator('[data-message-id]').getByRole('button', { name: '查看 折纸 Bot' }).first().click()
      await page.getByRole('dialog', { name: '折纸 Bot的资料' }).getByRole('button', { name: '配置成员' }).click()
      const dialog = page.getByRole('dialog', { name: '折纸 Bot', exact: true })
      await expect(dialog).toBeVisible()

      const quotaTab = dialog.getByRole('tab', { name: '额度与用量' })
      await expect(quotaTab).toBeVisible()
      await quotaTab.click()

      const breakdownHeading = dialog.getByRole('heading', { name: '同账号各 Bot 消耗' })
      await expect(breakdownHeading).toBeAttached()

      const header = dialog.locator('[data-slot="tabs"] > header')
      const scroller = dialog.locator(':scope > div:has([data-slot="tabs"])')

      await expect(scroller).toHaveCSS('overflow-y', 'auto')
      await expect(scroller).toHaveCSS('overscroll-behavior-y', 'contain')
      await expect.poll(
        () => scroller.evaluate(el => el.scrollHeight - el.clientHeight),
        { message: `${width}px 内容区应实际溢出至少 100px` },
      ).toBeGreaterThan(100)

      const shellState = await dialog.evaluate((dlg) => {
        const s = getComputedStyle(dlg)
        return {
          overflowY: s.overflowY,
          scrollHeight: dlg.scrollHeight,
          clientHeight: dlg.clientHeight,
        }
      })
      assert.ok(
        shellState.overflowY === 'hidden' || shellState.overflowY === 'clip',
        `弹窗壳不应滚动，实际 overflow-y: ${shellState.overflowY}`,
      )
      assert.ok(
        shellState.scrollHeight <= shellState.clientHeight + 1,
        `弹窗壳 scrollHeight (${shellState.scrollHeight}) 不应超过 clientHeight (${shellState.clientHeight})`,
      )

      const scrollContainers = await dialog.evaluate((dlg) => {
        const contentScroller = dlg.querySelector(':scope > div:has([data-slot="tabs"])')
        const vertical = Array.from(dlg.querySelectorAll('*'))
          .filter((el) => {
            const s = getComputedStyle(el)
            const rect = el.getBoundingClientRect()
            return (s.overflowY === 'auto' || s.overflowY === 'scroll') &&
              el.checkVisibility() && rect.height > 0 && el.scrollHeight > el.clientHeight
          })
        return {
          count: vertical.length,
          extras: vertical.filter(el => el !== contentScroller)
            .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 80) })),
          contentScrollerIncluded: vertical.includes(contentScroller),
        }
      })
      assert.equal(scrollContainers.count, 1, '弹窗内应恰好只有一个纵向滚动容器')
      assert.equal(scrollContainers.contentScrollerIncluded, true, '唯一纵向滚动容器应为 Sheet 内容区本体')
      assert.deepEqual(scrollContainers.extras, [], 'Sheet 内容区内部不应出现额外纵向滚动容器')

      const headerBefore = await header.boundingBox()
      const scrollMetrics = await scroller.evaluate((el) => {
        el.scrollTop = 0
        const start = el.scrollTop
        const max = el.scrollHeight - el.clientHeight
        el.scrollTop = el.scrollHeight
        return { start, end: el.scrollTop, max, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
      })
      assert.ok(scrollMetrics.scrollHeight - scrollMetrics.clientHeight > 100,
        `内容区应溢出至少 100px (${scrollMetrics.scrollHeight} - ${scrollMetrics.clientHeight})`)
      assert.ok(
        scrollMetrics.end > scrollMetrics.start && Math.abs(scrollMetrics.max - scrollMetrics.end) <= 1,
        `内容区应能滚到底 (${scrollMetrics.start} -> ${scrollMetrics.end} / ${scrollMetrics.max})`,
      )

      // Wheel inside scroller should not scroll <main> or document.
      const scrollerBox = await scroller.boundingBox()
      assert.ok(scrollerBox, '内容区 boundingBox 存在')
      await page.mouse.move(scrollerBox.x + scrollerBox.width / 2, scrollerBox.y + scrollerBox.height / 2)
      await page.mouse.wheel(0, 200)

      const pageScroll = await page.evaluate(() => ({
        mainScrollTop: document.querySelector('main')?.scrollTop ?? 0,
        windowScrollY: window.scrollY,
      }))
      assert.equal(pageScroll.mainScrollTop, mainBefore, '弹窗滚动时底层 <main> 不应跟着滚动')
      assert.equal(pageScroll.windowScrollY, 0, '弹窗滚动时 window 不应滚动')

      const headerAfter = await header.boundingBox()
      assert.ok(headerBefore && headerAfter && Math.abs(headerAfter.y - headerBefore.y) < 1,
        `内容区滚动时头部应保持固定 (${headerBefore?.y} -> ${headerAfter?.y})`)

      await expect(breakdownHeading).toBeInViewport({ ratio: 1 })
      const [dlgBox, headingBox] = await Promise.all([dialog.boundingBox(), breakdownHeading.boundingBox()])
      assert.ok(
        dlgBox && headingBox && headingBox.y >= dlgBox.y && headingBox.y + headingBox.height <= dlgBox.y + dlgBox.height + 1,
        '「同账号各 Bot 消耗」标题完整位于弹窗可视区域内',
      )
    } finally {
      await page.close()
    }
  })
}
