import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const routes = [
  ['/', '.workbench > div:last-child', '[data-testid="workbench-row"]'],
  ['/inbox', '.inbox-content', '.inbox-group h2'],
  ['/settings', '.settings-page [role="tabpanel"]', '[data-panel-section]'],
  ['/p/cadora/group?tab=board', '[data-testid="kanban-board"]', '[data-lane-list] li'],
  ['/p/cadora/group', '.group-chat-scroll [role="log"]', '.group-chat-scroll [data-message-id]'],
  ['/p/cadora/pm', '.chat-column-scroll', '.chat-column-scroll [data-message-id]'],
  ['/p/cadora/knowledge', '[role="tabpanel"] h2', '[role="tabpanel"] h2'],
]

// Cadora Iris: a reading area lies on the canvas, or inside the one content card the page declares
// ([data-content-panel] / [data-admin-panel], or the inbox split view's list column [data-reading-surface]);
// nothing between adds a second surface.
test('C3: all seven PC reading areas use the flat canvas surface', async () => {
  const browser = await chromium.launch()
  try {
    for (const width of [1280, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      for (const [path, content, ready] of routes) {
        await page.goto(`${base}/#${path}`)
        const main = page.getByRole('main')
        await expect(main.locator(ready).filter({ visible: true }).first()).toBeVisible()
        const { canvas, pane, layers } = await main.locator(content).filter({ visible: true }).first().evaluate(element => {
          const main = element.closest('main')
          const probe = document.createElement('span')
          probe.style.backgroundColor = 'var(--bg-canvas)'
          main.append(probe)
          const canvas = getComputedStyle(probe).backgroundColor
          probe.remove()
          const layers = []
          for (let node = element; node !== main; node = node.parentElement) {
            if (node.matches('[data-content-panel], [data-admin-panel], [data-reading-surface]')) continue
            const style = getComputedStyle(node)
            layers.push({
              node: node.id || node.dataset.testid || node.localName,
              background: style.backgroundColor,
              border: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
              radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
              shadow: style.boxShadow,
            })
          }
          return { canvas, pane: getComputedStyle(main).backgroundColor, layers }
        })
        const label = `${width}px ${path}`
        assert.equal(pane, canvas, `${label}: main uses the canvas token`)
        for (const layer of layers) {
          assert.ok([canvas, 'rgba(0, 0, 0, 0)'].includes(layer.background),
            `${label}: ${layer.node} adds a separate surface (${layer.background})`)
          assert.ok([...layer.border, ...layer.radii].every(value => value === '0px') && layer.shadow === 'none',
            `${label}: ${layer.node} frames the reading area`)
        }
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
