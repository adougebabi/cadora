// cadora: T-669 C1
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = preview || 'http://cadora.test'
const views = [
  ['/#/p/cadora/group', /项目组$/, '[data-message-id]'],
  ['/#/p/cadora/group?tab=board', /看板 \(\d+\)$/, '.board-card-list'],
  ['/#/p/cadora/knowledge', /项目知识$/],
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
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      const header = page.locator('main header[data-mobile-page-header]')
      await page.goto(new URL('/#/inbox', base).href)
      await expect(header.getByRole('heading', { level: 1 })).toBeVisible()
      const reference = await metrics(header)
      assert.ok(reference.height <= 48 && reference.borderWidth > 0, '基准页应有底部分割线，且页头高度至多 48px')
      assert.equal(reference.borderStyle, 'solid')

      for (const [path, title, ready] of views) {
        await page.goto(new URL(path, base).href)
        if (ready) await expect(page.locator(ready).first()).toBeVisible()
        await expect(page.locator('main header[data-testid="group-bar"]')).toHaveCount(1)
        await expect(header.getByRole('heading', { name: title, level: 1 })).toBeVisible()
        assert.deepEqual(await metrics(header), reference, `${width}px ${path} 与公共收件箱的页头指标`)
        const back = header.getByRole('button', { name: /^返回/ })
        await expect(back).toBeVisible()
        const inset = await back.evaluate(button => {
          const header = button.closest('header')
          header.style.setProperty('--ui-space-12', '10px')
          try {
            return button.getBoundingClientRect().left - header.getBoundingClientRect().left
          } finally {
            header.style.removeProperty('--ui-space-12')
          }
        })
        assert.equal(inset, parseFloat(reference.leftPadding) - 10, `${width}px ${path} 返回按钮使用共享间距 token`)
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
