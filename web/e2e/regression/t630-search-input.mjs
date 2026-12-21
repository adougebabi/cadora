// cadora: T-630 C1
// cadora: T-630 C3
// cadora: T-630 C4
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webSrc = path.resolve(__dirname, '../../src')

const browser = await chromium.launch()
try {
  // C1: On mobile viewports (<=768px), the search icon must not overlap the placeholder or input text.
  for (const width of [390, 500, 768]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    await page.goto(`${base}/#/p/cadora/group`)
    await page.locator('[data-message-id]').first().waitFor({ state: 'visible' })
    await page.keyboard.press('Control+k')

    const input = page.locator('#project-search')
    await expect(input, `${width}px: #project-search visible`).toBeVisible()
    await expect(input).toHaveAttribute('placeholder', '搜索项目、消息…')

    const metrics = await page.evaluate(() => {
      const el = document.querySelector('#project-search')
      const icon = document.querySelector('.rail-search > svg')
      const kbd = document.querySelector('.rail-search kbd')
      const filterBtn = document.querySelector('button[aria-label="只看运行中的项目"]')
      const cs = getComputedStyle(el)
      return {
        inputRect: el.getBoundingClientRect().toJSON(),
        iconRect: icon ? icon.getBoundingClientRect().toJSON() : null,
        kbdRect: kbd ? kbd.getBoundingClientRect().toJSON() : null,
        paddingLeft: Number.parseFloat(cs.paddingLeft),
        paddingRight: Number.parseFloat(cs.paddingRight),
        filterRect: filterBtn ? filterBtn.getBoundingClientRect().toJSON() : null,
      }
    })

    assert.ok(metrics.iconRect, `${width}px: search icon should be present`)
    const iconRightOffset = metrics.iconRect.right - metrics.inputRect.left
    assert.ok(
      metrics.paddingLeft >= iconRightOffset + 4,
      `${width}px: input paddingLeft (${metrics.paddingLeft}px) must clear search icon right edge (${iconRightOffset}px)`,
    )
    if (metrics.kbdRect) {
      const kbdLeftOffset = metrics.inputRect.right - metrics.kbdRect.left
      assert.ok(
        metrics.paddingRight >= kbdLeftOffset + 4,
        `${width}px: input paddingRight (${metrics.paddingRight}px) must clear kbd (${kbdLeftOffset}px)`,
      )
    }
    assert.ok(metrics.filterRect, `${width}px: filter button should be present`)
    assert.ok(
      metrics.filterRect.width >= 44 && metrics.filterRect.height >= 44,
      `${width}px: filter button hit area must be >= 44x44px (got ${metrics.filterRect.width}x${metrics.filterRect.height})`,
    )
    await page.close()
  }

  // C3: On desktop viewports (1024/1280/1440), the sidebar search row geometry and computed styles remain unchanged.
  for (const width of [1024, 1280, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      hasTouch: false,
      reducedMotion: 'reduce',
    })
    await page.goto(`${base}/#/p/cadora/group`)
    await page.locator('[data-message-id]').first().waitFor({ state: 'visible' })

    const input = page.locator('#project-search')
    await expect(input, `${width}px: #project-search visible`).toBeVisible()

    const desktopMetrics = await page.evaluate(() => {
      const el = document.querySelector('#project-search')
      const kbd = document.querySelector('.rail-search kbd')
      const filterBtn = document.querySelector('button[aria-label="只看运行中的项目"]')
      const inputCs = getComputedStyle(el)
      const btnCs = getComputedStyle(filterBtn)
      return {
        inputHeight: el.getBoundingClientRect().height,
        inputPaddingLeft: inputCs.paddingLeft,
        inputPaddingRight: inputCs.paddingRight,
        inputFontSize: inputCs.fontSize,
        inputBorderRadius: inputCs.borderRadius,
        hasKbd: !!kbd,
        kbdFontSize: kbd ? getComputedStyle(kbd).fontSize : null,
        btnWidth: filterBtn.getBoundingClientRect().width,
        btnHeight: filterBtn.getBoundingClientRect().height,
        btnBorderRadius: btnCs.borderRadius,
      }
    })

    assert.equal(desktopMetrics.inputHeight, 40, `${width}px: desktop input height unchanged`)
    assert.equal(desktopMetrics.inputPaddingLeft, '32px', `${width}px: desktop input paddingLeft unchanged`)
    assert.equal(desktopMetrics.inputPaddingRight, '36px', `${width}px: desktop input paddingRight unchanged`)
    assert.equal(desktopMetrics.inputFontSize, '14px', `${width}px: desktop input fontSize unchanged`)
    assert.equal(desktopMetrics.inputBorderRadius, '10px', `${width}px: desktop input borderRadius unchanged`)
    assert.equal(desktopMetrics.hasKbd, true, `${width}px: desktop kbd shortcut visible`)
    assert.equal(desktopMetrics.kbdFontSize, '12px', `${width}px: desktop kbd fontSize unchanged`)
    assert.equal(desktopMetrics.btnWidth, 32, `${width}px: desktop filter button width unchanged`)
    assert.equal(desktopMetrics.btnHeight, 32, `${width}px: desktop filter button height unchanged`)
    assert.equal(desktopMetrics.btnBorderRadius, '8px', `${width}px: desktop filter button borderRadius unchanged`)
    await page.close()
  }

  // C4: Layout files do not introduce single-width media queries, arbitrary breakpoints, or window.innerWidth checks.
  const layoutFiles = [
    path.join(webSrc, 'components/layout/index.tsx'),
    path.join(webSrc, 'components/layout/sidebar.css'),
  ]
  const standardPx = new Set([767, 768, 769, 1023, 1024])
  for (const file of layoutFiles) {
    const src = fs.readFileSync(file, 'utf8')
    const mediaRe = /@media\s*\([^)]*(?:max|min)-(?:width|inline-size)\s*:\s*(\d+(?:\.\d+)?)(px|rem)/gi
    for (const m of src.matchAll(mediaRe)) {
      if (m[2].toLowerCase() === 'px') {
        assert.ok(standardPx.has(Number(m[1])), `${file}: unexpected single-width @media ${m[0]}`)
      }
    }
    assert.equal(/\b(?:max|min)-\[\d+(?:\.\d+)?(?:px|rem)\]:/.test(src), false, `${file}: arbitrary breakpoint class forbidden`)
    assert.equal(/\bwindow\.innerWidth\s*[<>!=]=?\s*\d+/.test(src), false, `${file}: window.innerWidth numeric branch forbidden`)
  }
} finally {
  await browser.close()
}
