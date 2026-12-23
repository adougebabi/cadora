// cadora: T-697 C1
// cadora: T-697 C2
// cadora: T-697 C3
// cadora: T-697 C4
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import launch from '../../../internal/space/browser.cjs'

const base = process.argv[2].replace(/\/$/, '')
const evidence = process.env.CADORA_EVIDENCE_DIR || tmpdir()
const browser = await launch()

async function readySlots(page, expectedCount, mergeUsage, mergeQueued) {
  const panel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
  const summary = panel.getByRole('button', { name: /^Bot 槽位/ })
  const merge = page.getByRole('group', { name: '合并槽位', exact: true })
  await expect(summary).toContainText(`运行中 ${expectedCount}`)
  await expect(summary).not.toContainText('未知')
  await expect(merge).toContainText(`占用 ${mergeUsage}/1`)
  await expect(merge).toContainText(`排队合并 ${mergeQueued}`)
  await expect(merge).not.toContainText('未知')
  return { panel, summary, merge }
}

try {
  for (const scenario of ['mixed', 'merge-only', 'ordinary-only']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board&t697-slots=${scenario}`)
      const expectedCount = scenario === 'merge-only' ? 0 : 2
      const mergeUsage = scenario === 'ordinary-only' ? 0 : 1
      const mergeQueued = scenario === 'mixed' ? 2 : scenario === 'merge-only' ? 1 : 0
      await readySlots(page, expectedCount, mergeUsage, mergeQueued)
    } finally {
      await page.close()
    }
  }

  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390 })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board&t697-slots=mixed`)
      const { panel, merge } = await readySlots(page, 2, 1, 2)
      const clip = await page.evaluate(([panelElement, mergeElement]) => {
        const first = panelElement.getBoundingClientRect()
        const second = mergeElement.getBoundingClientRect()
        const left = Math.min(first.left, second.left)
        const top = Math.min(first.top, second.top)
        const right = Math.max(first.right, second.right)
        const bottom = Math.max(first.bottom, second.bottom)
        return { x: left, y: top, width: right - left, height: bottom - top }
      }, [await panel.elementHandle(), await merge.elementHandle()])
      await page.screenshot({ path: join(evidence, `t697-slots-${width}.png`), clip })
    } finally {
      await page.close()
    }
  }

  console.log('ok t697-merge-slot-count')
} finally {
  await browser.close()
}

// Compare only pages outside the changed slot area; the guard records all viewports and reports every failure.
const unchangedPagesGuard = fileURLToPath(new URL('./t695-unchanged-layout.mjs', import.meta.url))
try {
  execFileSync(process.execPath, [unchangedPagesGuard, base], { stdio: 'inherit' })
} catch (error) {
  process.exitCode = error.status || 1
}
