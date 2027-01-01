// cadora: T-614 C1
// 手机宽度打开公共收件箱：吸顶区（标题行 + 筛选行）总高不超过可见视口的 12%。
// 较矮的屏幕装不下时，筛选行缩到最矮为止：上限是统一手机顶栏高 + 紧凑控件高 + 1px 接缝（T-847 起顶栏由 48px 统一为 54px）。
// 刘海屏（PWA，viewport-fit=cover）的状态栏与底部横条安全区由系统占用，不算吸顶区也不算可见视口：
// 吸顶区高度 = .inbox-top 高度 − 顶栏为安全区垫的高度，可见视口 = innerHeight − 上下安全区。
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

// [宽, 高, 顶部安全区, 底部安全区]：常见刘海屏 PWA、普通浏览器与较矮的安卓屏。
const phones = [
  [390, 844, 47, 34],
  [390, 844, 0, 0],
  [375, 812, 44, 34],
  [430, 932, 59, 34],
  [500, 844, 0, 0],
  [360, 740, 24, 0],
  [390, 700, 0, 0],
]

const browser = await launchBrowser()
try {
  for (const [width, height, top, bottom] of phones) {
    const label = `${width}x${height} inset ${top}/${bottom}`
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom, left: 0, right: 0 } })
    await page.goto(`${base}/#/inbox`)
    const sticky = page.locator('.inbox-top')
    const filters = page.getByRole('tablist', { name: '筛选收件箱' })
    await expect(page.locator('.inbox-group article').first()).toBeVisible()
    await expect(filters.getByRole('tab').first()).toBeVisible()

    const m = await sticky.evaluate(el => {
      const header = el.querySelector('header')
      const padTop = parseFloat(getComputedStyle(header).paddingTop) || 0
      const rect = el.getBoundingClientRect()
      const filters = el.querySelector('[role="tablist"]').getBoundingClientRect()
      const tokens = getComputedStyle(document.documentElement)
      const token = name => parseFloat(tokens.getPropertyValue(name))
      const floor = token('--ui-page-header-mobile-h') + token('--ui-control-h-compact') + 1
      return { height: rect.height, padTop, top: rect.top, floor, filtersTop: filters.top, filtersBottom: filters.bottom, headerBottom: header.getBoundingClientRect().bottom }
    })
    const rows = m.height - m.padTop
    const visible = height - top - bottom
    assert.ok(m.floor > 0, `${label}: header and control height tokens are readable`)
    const limit = Math.max(visible * 0.12, m.floor)
    assert.ok(rows <= limit + 0.01, `${label}: sticky title + filter rows take ${rows.toFixed(1)}px of ${visible}px, over ${limit.toFixed(1)}px`)
    // Both rows are really inside the sticky area (the filter row was not pushed out to cheat the height).
    assert.ok(m.filtersTop >= m.headerBottom - 1 && m.filtersBottom <= m.top + m.height, `${label}: filter row sits inside the sticky area under the title row`)

    // It stays pinned and the same height while the list scrolls.
    const after = await page.locator('main').evaluate(main => {
      main.scrollTop = main.scrollHeight
      const r = main.querySelector('.inbox-top').getBoundingClientRect()
      return { top: r.top, height: r.height, scrolled: main.scrollTop }
    })
    assert.ok(after.scrolled > 0 && after.top === 0 && Math.abs(after.height - m.height) < 0.5, `${label}: sticky area stays pinned at the same height`)
    await page.close()
  }
  console.log('ok t614-inbox-sticky-height')
} finally {
  await browser.close()
}
