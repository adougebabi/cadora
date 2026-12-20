// cadora: T-619 C4
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
// Existing mobile content edges measured before the desktop changes.
const routes = [
  ['/', '.workbench > div:last-child', '[data-testid="workbench-row"]', 0, '16px'],
  ['/inbox', '.inbox-content', '.inbox-group h2', 0, '16px'],
  ['/settings', '.settings-page [role="tabpanel"]', '[data-pattern-card]', 0, '12px'],
  ['/p/cadora/group?tab=board', '[data-testid="kanban-board"]', '[data-lane-list] li', 0, '12px'],
  ['/p/cadora/group', '.group-chat-scroll [role="log"]', '.group-chat-scroll [data-message-id]', 26, '0px'],
  ['/p/cadora/pm', '.chat-column-scroll', '.chat-column-scroll [data-message-id]', 0, '0px'],
  ['/p/cadora/knowledge', '[role="tabpanel"] h2', '[role="tabpanel"] h2', 12, '0px'],
]

const browser = await chromium.launch()
try {
  for (const width of [390, 500]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
    const main = page.getByRole('main')
    const header = main.locator('header:has(h1)')
    const nav = page.getByRole('navigation', { name: '主导航' })
    for (const [path, column, ready, gutter, padding] of routes) {
      await page.goto(`${base}/#${path}`)
      await expect(main.locator(ready).filter({ visible: true }).first()).toBeVisible()
      await expect(header).toBeVisible()
      const primary = !path.startsWith('/p/')
      const usesMobilePageHeader = !primary || path === '/inbox'
      const label = `${width}px ${path}`
      assert.deepEqual(await header.evaluate(el => {
        const box = el.getBoundingClientRect()
        const title = el.querySelector('h1')
        const titleBox = title.getBoundingClientRect()
        return {
          height: box.height,
          width: box.width,
          titleSize: getComputedStyle(title).fontSize,
          titleX: titleBox.left - box.left,
          titleY: titleBox.top - box.top,
          divider: getComputedStyle(el).borderBottomWidth,
        }
      }), {
        height: 48,
        width,
        titleSize: '16px',
        titleX: usesMobilePageHeader ? 56 : path === '/' ? 16 : 52,
        titleY: usesMobilePageHeader ? 15 : 13.5,
        divider: usesMobilePageHeader ? '0px' : '1px',
      }, `${label}: mobile header`)
      const content = main.locator(column).filter({ visible: true }).first()
      assert.deepEqual(await content.evaluate(el => {
        const { left, right } = el.getBoundingClientRect()
        return { left, right, padding: getComputedStyle(el).paddingInline }
      }), { left: gutter, right: width - gutter, padding }, `${label}: mobile content edges`)
      await expect(nav).toHaveCount(primary ? 1 : 0)
      if (path !== '/') await expect(header.getByRole('button', { name: /^返回/ })).toBeVisible()
      assert.ok(await main.evaluate(el => el.scrollWidth <= el.clientWidth), `${label}: no horizontal overflow`)

      if (path === '/') {
        await header.getByRole('button', { name: '工作台操作' }).click()
        await page.getByRole('menuitem', { name: '搜索' }).click()
        const search = header.getByRole('searchbox')
        await search.fill('无匹配项目 619')
        await expect(main.getByText('没有匹配的项目或消息')).toBeVisible()
        await header.getByRole('button', { name: '取消' }).click()
        await expect(main.getByTestId('workbench-row').first()).toBeVisible()
      }
      if (path === '/inbox') {
        const filter = main.getByRole('button', { name: /^异常与卡住 \(/ })
        await filter.click()
        await expect(filter).toHaveAttribute('aria-pressed', 'true')
        await expect(main.locator('.inbox-group')).toHaveCount(1)
      }
      if (path === '/settings') {
        const tab = main.getByRole('tab', { name: '引擎', exact: true })
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true')
      }
      if (path.endsWith('?tab=board')) {
        await header.getByRole('button', { name: '搜索', exact: true }).click()
        await expect(main.getByRole('searchbox', { name: '搜索任务' })).toBeFocused()
      }
      if (path.endsWith('/group') || path.endsWith('/pm')) {
        const composer = main.getByTestId('composer-frame').locator('textarea')
        await composer.fill('移动端草稿')
        await expect(composer).toHaveValue('移动端草稿')
      }
      if (path.endsWith('/knowledge')) {
        const history = main.getByRole('tab', { name: /变更历史/ })
        await history.click()
        await expect(history).toHaveAttribute('aria-selected', 'true')
      }
    }
    await page.close()
  }
  console.log('ok t619-mobile-layout')
} finally {
  await browser.close()
}
