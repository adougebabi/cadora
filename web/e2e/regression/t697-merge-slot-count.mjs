// cadora: T-697 C1
// cadora: T-697 C2
// cadora: T-697 C3
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()
try {
  for (const scenario of ['mixed', 'merge-only', 'ordinary-only']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.route('**/api/v1/spaces', async route => {
      const response = await route.fetch()
      const spaces = await response.json()
      const activeRuns = spaces.flatMap(space => space.running ?? [])
      const ordinary = activeRuns.filter(run => run.kind !== 'integrate').slice(0, 2)
      const merge = { runId: 'R-T697-merge', taskId: 'T-91021', projectId: 'mist-tide', title: '集成运行', kind: 'integrate', botId: 'mist-tide-dev-1' }
      const selected = scenario === 'mixed' ? [...ordinary, merge] : scenario === 'merge-only' ? [merge] : ordinary
      const changed = spaces.map(space => ({
        ...space,
        running: selected.filter(run => run.botId && (run.botId === 'mist-tide-dev-1' ? space.id === 'demo-node-amber' : space.id === 'demo-node-ivory')),
        mergeSlots: { limit: 1, used: scenario === 'mixed' || scenario === 'merge-only' ? 1 : 0, queued: scenario === 'mixed' ? 2 : 0 },
      }))
      await route.fulfill({ response, json: changed })
    })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
      const panel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
      const summary = panel.getByRole('button', { name: /^Bot 槽位/ })
      await expect(summary).toContainText(scenario === 'mixed' || scenario === 'ordinary-only' ? '运行中 2' : '运行中 0')
      const mergeRow = page.getByRole('group', { name: '合并槽位', exact: true })
      await expect(mergeRow).toContainText(scenario === 'mixed' || scenario === 'merge-only' ? '占用 1/1' : '占用 0/1')
      await expect(mergeRow).toContainText(scenario === 'mixed' ? '排队合并 2' : '排队合并 0')
    } finally {
      await page.close()
    }
  }
  console.log('ok t697-merge-slot-count')
} finally {
  await browser.close()
}
