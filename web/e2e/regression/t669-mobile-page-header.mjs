// cadora: T-669 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2]
const views = [
  ['/#/p/cadora/group', /项目组$/, '[data-message-id]'],
  ['/#/p/cadora/group?tab=board', /看板 \(\d+\)$/, '.board-card-list'],
  ['/#/p/cadora/knowledge', /项目知识$/, 'main h2'],
]

async function metrics(header) {
  return header.evaluate(element => {
    const style = getComputedStyle(element)
    const { height, bottom } = element.getBoundingClientRect()
    const borderWidth = parseFloat(style.borderBottomWidth)
    return {
      height,
      leftPadding: style.paddingLeft,
      rightPadding: style.paddingRight,
      titleSize: getComputedStyle(element.querySelector('h1')).fontSize,
      dividerTop: bottom - borderWidth,
      dividerBottom: bottom,
      borderWidth,
      borderStyle: style.borderBottomStyle,
      borderColor: style.borderBottomColor,
    }
  })
}

const browser = await chromium.launch()
try {
  for (const width of [390, 500, 768]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      hasTouch: true,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    try {
      const header = page.locator('main header[data-mobile-page-header]')
      await page.goto(new URL('/#/inbox', base).href)
      await expect(header.getByRole('heading', { level: 1 })).toBeVisible()
      const reference = await metrics(header)
      assert.ok(reference.height <= 48 && reference.borderWidth > 0, '基准页应有底部分割线，且页头高度至多 48px')
      assert.equal(reference.borderStyle, 'solid')

      for (const [path, title, ready] of views) {
        await page.goto(new URL(path, base).href)
        await expect(page.locator(ready).first()).toBeVisible()
        await expect(page.locator('main header[data-testid="group-bar"]')).toHaveCount(1)
        await expect(header.getByRole('heading', { name: title, level: 1 })).toBeVisible()
        assert.deepEqual(await metrics(header), reference, `${width}px ${path} 与公共收件箱的页头指标`)
      }
      await page.goto(new URL('/#/p/sand-bell/knowledge', base).href)
      await expect(page.getByText('此项目没有演示知识')).toBeVisible()
      await expect(header.getByText('没有可用的项目知识')).toBeVisible()
      assert.deepEqual(await metrics(header), reference, `${width}px 无知识数据时保留共享页头尺寸`)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
