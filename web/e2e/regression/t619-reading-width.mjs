// cadora: T-619 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const routes = [
  ['工作台', '/', '.workbench > div:last-child', '[data-testid="workbench-row"]'],
  ['公共收件箱', '/inbox', '.inbox-group', '.inbox-group h2', '.inbox-filters'],
  ['设置', '/settings', '.settings-page [role="tabpanel"] > div', '[data-pattern-card]', '.settings-page [role="tablist"]'],
  ['任务看板', '/p/cadora/group?tab=board', '[role="tabpanel"]:has([data-testid="kanban-board"])', '[data-lane-list] li', '[data-testid="board-toolbar"]'],
  ['项目组', '/p/cadora/group', '.group-chat-scroll [role="log"]', '.group-chat-scroll [data-message-id]', '[data-testid="composer-frame"]'],
  ['PM 直连', '/p/cadora/pm', '.chat-column-scroll', '.chat-column-scroll [data-message-id]', '[data-testid="composer-frame"]'],
  ['项目知识', '/p/cadora/knowledge', '[role="tabpanel"] h2', '[role="tabpanel"] h2'],
]

const browser = await chromium.launch()
try {
  for (const width of [1024, 1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    for (const [title, path, column, ready, aligned] of routes) {
      await page.goto(`${base}/#${path}`)
      const main = page.getByRole('main')
      await expect(main.locator(ready).filter({ visible: true }).first()).toBeVisible()
      const geometry = await main.locator(column).filter({ visible: true }).first().evaluate(el => {
        const pane = el.closest('main').querySelector('header:has(h1)').getBoundingClientRect()
        const { left, right, width } = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return {
          width,
          left: left - pane.left,
          right: pane.right - right,
          expected: Math.min(parseFloat(style.getPropertyValue('--ui-card-w-wide')),
            pane.width - 2 * parseFloat(style.getPropertyValue('--ui-space-24'))),
        }
      })
      const label = `${width}px ${title}`
      assert.ok(Math.abs(geometry.width - geometry.expected) < 1,
        `${label}: content width ${geometry.width}px, expected ${geometry.expected}px`)
      assert.ok(Math.abs(geometry.left - geometry.right) < 1,
        `${label}: matching gutters, got ${geometry.left}px and ${geometry.right}px`)
      if (aligned) {
        const box = await main.locator(column).filter({ visible: true }).first().boundingBox()
        const other = main.locator(aligned).first()
        await expect(other).toBeVisible()
        const controlBox = await other.boundingBox()
        assert.ok(Math.abs(box.x - controlBox.x) < 1 && Math.abs(box.width - controlBox.width) < 1,
          `${label}: controls and content share both edges`)
      }
    }
    await page.close()
  }
  console.log('ok t619-reading-width')
} finally {
  await browser.close()
}
