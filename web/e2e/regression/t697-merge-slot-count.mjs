// cadora: T-697 C1
// cadora: T-697 C2
// cadora: T-697 C3
// cadora: T-697 C4
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const evidence = process.env.CADORA_EVIDENCE_DIR || tmpdir()
const browser = await chromium.launch()

function scenarioSpaces(spaces, scenario) {
  const projectBots = [...new Map(spaces.flatMap(space => (space.bots ?? [])
    .filter(bot => space.projects?.includes('mist-tide'))
    .map(bot => [bot.id, { ...bot, spaceId: space.id }])).entries()).values()]
  assert.ok(projectBots.length >= 2, '接口需返回至少两个雾汐项目 Bot，才能构造两个普通运行')
  const ordinary = [0, 1].map((index) => ({
    runId: `R-T697-ordinary-${index + 1}`,
    taskId: `T-T697-ordinary-${index + 1}`,
    projectId: 'mist-tide',
    title: `普通运行 ${index + 1}`,
    kind: index === 1 ? 'verify' : 'dev',
    botId: projectBots[index].id,
    spaceId: projectBots[index].spaceId,
    bot: projectBots[index].name,
    startedAt: Date.now(),
    lastActivity: Date.now(),
    stalled: false,
  }))
  const merge = {
    runId: 'R-T697-merge', taskId: 'T-T697-merge', projectId: 'mist-tide', title: '集成运行',
    kind: 'integrate', botId: projectBots[0].id, spaceId: projectBots[0].spaceId, bot: projectBots[0].name,
    startedAt: Date.now(), lastActivity: Date.now(), stalled: false,
  }
  const selected = scenario === 'mixed' ? [...ordinary, merge] : scenario === 'merge-only' ? [merge] : ordinary
  return spaces.map(space => {
    const running = selected.filter(run => run.spaceId === space.id)
    const ordinaryCount = running.filter(run => run.kind !== 'integrate').length
    const integrationCount = running.filter(run => run.kind === 'integrate').length
    return {
      ...space,
      running,
      slotsUsed: ordinaryCount,
      mergeSlots: { limit: 1, used: integrationCount, queued: scenario === 'mixed' ? 2 : scenario === 'merge-only' ? 1 : 0 },
    }
  })
}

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
    let supplied = 0
    await page.route('**/api/v1/spaces', async route => {
      const response = await route.fetch()
      const spaces = await response.json()
      supplied++
      await route.fulfill({ response, json: scenarioSpaces(spaces, scenario) })
    })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
      const expectedCount = scenario === 'merge-only' ? 0 : 2
      const mergeUsage = scenario === 'ordinary-only' ? 0 : 1
      const mergeQueued = scenario === 'mixed' ? 2 : scenario === 'merge-only' ? 1 : 0
      await readySlots(page, expectedCount, mergeUsage, mergeQueued)
      assert.ok(supplied > 0, `${scenario}: spaces 接口响应未被拦截`)
    } finally {
      await page.close()
    }
  }

  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390 })
    await page.route('**/api/v1/spaces', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: scenarioSpaces(await response.json(), 'mixed') })
    })
    try {
      await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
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
