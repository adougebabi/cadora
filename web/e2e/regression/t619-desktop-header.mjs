// cadora: T-619 C1
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const routes = [
  ['工作台', '/'],
  ['公共收件箱', '/inbox'],
  ['设置', '/settings'],
  ['任务看板', '/p/cadora/group?tab=board'],
  ['项目组', '/p/cadora/group'],
  ['PM 直连', '/p/cadora/pm'],
  ['项目知识', '/p/cadora/knowledge'],
  ['项目设置', '/p/cadora/settings'],
  ['空间', '/spaces'],
]

const browser = await chromium.launch()
try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    let workbench
    for (const [title, path] of routes) {
      await page.goto(`${base}/#${path}`)
      const header = page.locator('main header:has(h1)')
      await expect(header.getByRole('heading', { level: 1 })).toContainText(title)
      if (path === '/p/cadora/settings') await expect(header.locator('h1 + div')).toBeVisible()
      const geometry = await header.evaluate(el => {
        const title = el.querySelector('h1')
        const style = getComputedStyle(el)
        const headerBox = el.getBoundingClientRect()
        const titleBox = title.getBoundingClientRect()
        return {
          top: headerBox.top - el.closest('main').getBoundingClientRect().top,
          left: headerBox.left,
          width: headerBox.width,
          paneWidth: el.closest('main').clientWidth,
          height: headerBox.height,
          padding: style.paddingInline,
          divider: style.borderBottomWidth,
          dividerColor: style.borderBottomColor,
          background: style.backgroundColor,
          font: getComputedStyle(title).fontSize,
          titleX: titleBox.left - headerBox.left,
          titleY: titleBox.top - headerBox.top,
          gap: headerBox.bottom - titleBox.bottom,
        }
      })
      const label = `${width}px ${title}`
      assert.equal(geometry.font, '14px', `${label}: title size`)
      assert.equal(geometry.height, 56, `${label}: header height`)
      assert.equal(geometry.padding, '24px', `${label}: header padding`)
      assert.equal(geometry.divider, '1px', `${label}: bottom divider`)
      assert.equal(geometry.top, 0, `${label}: header starts at the top of the pane`)
      // The group chat scrolls inside its message pane instead of reserving a scrollbar in main.
      const { width: headerWidth, paneWidth, ...alignment } = geometry
      assert.equal(headerWidth, paneWidth, `${label}: header spans its pane`)
      workbench ??= alignment
      assert.deepEqual(alignment, workbench, `${label}: title and divider align with the workbench`)
      await expect(header).toHaveAttribute('data-page-header', 'desktop')
    }
    await page.close()
  }
  console.log('ok t619-desktop-header')
} finally {
  await browser.close()
}
