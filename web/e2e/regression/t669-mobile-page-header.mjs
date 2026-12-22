// cadora: T-669 C1
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = preview || 'http://cadora.test'
const views = [
  '/#/p/cadora/group',
  '/#/p/cadora/group?tab=board',
  '/#/p/cadora/knowledge',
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
      const inboxHeader = page.getByTestId('inbox-bar').and(header)
      await page.goto(new URL('/#/inbox', base).href)
      await expect(inboxHeader.getByRole('heading', { level: 1 })).toBeVisible()
      const reference = await metrics(inboxHeader)
      assert.ok(reference.height <= 48 && reference.borderWidth > 0, '基准页应有底部分割线，且页头高度至多 48px')
      assert.equal(reference.borderStyle, 'solid')

      for (const path of views) {
        await page.goto('about:blank')
        await page.goto(new URL(path, base).href)
        const projectHeader = page.getByTestId('group-bar').and(header)
        await expect(page.getByTestId('group-bar')).toHaveCount(1)
        await expect(projectHeader.getByRole('heading', { level: 1 })).toBeVisible()
        assert.deepEqual(await metrics(projectHeader), reference, `${width}px ${path} 与公共收件箱的页头指标`)
        const back = projectHeader.locator(':scope > button')
        await expect(back).toBeVisible()
        const margin = await back.evaluate(button => {
          const header = button.closest('header')
          const token = '--ui-space-12'
          const originalValue = header.style.getPropertyValue(token)
          const originalPriority = header.style.getPropertyPriority(token)
          header.style.setProperty(token, '10px')
          try {
            return getComputedStyle(button).marginInlineStart
          } finally {
            header.style.setProperty(token, originalValue, originalPriority)
          }
        })
        assert.equal(margin, '-10px', `${width}px ${path} 返回按钮使用共享间距 token`)
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
