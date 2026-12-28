// cadora: T-816 C1
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const provided = `${process.env.CADORA_EVIDENCE_DIR}/browser.cjs`
const launch = createRequire(import.meta.url)(existsSync(provided) ? provided
  : fileURLToPath(new URL('../../../internal/space/browser.cjs', import.meta.url)))
const browser = await launch()

async function openBoard(page, project, scenario) {
  await page.goto('about:blank')
  await page.goto(`${base}/#/p/${project}/group?tab=board&mock-slot-shares=${scenario}`)
  const panel = page.getByRole('region', { name: 'Bot 槽位', exact: true })
  await expect(panel, '看板应有 Bot 槽位区').toBeVisible({ timeout: 15_000 })
  await panel.getByRole('button', { name: /^Bot 槽位/ }).click()
  const details = page.getByRole('dialog', { name: 'Bot 槽位详情' })
  await expect(details).toBeVisible()
  return details
}

async function openSpaces(page, scenario) {
  await page.goto('about:blank')
  await page.goto(`${base}/#/spaces?mock-slot-shares=${scenario}`)
  await page.getByRole('button', { name: /并发设置/ }).click({ timeout: 15_000 })
  const sheet = page.getByRole('dialog', { name: '并发设置' })
  await expect(sheet.getByRole('heading', { name: '项目槽位' })).toBeVisible()
  return sheet
}

const names = { 'mist-tide': '雾汐标本馆', cadora: 'cadora' }
// [在用, 当前可用, 空间槽位, 其他项目占用]; full 里雾汐在白砂演示节点是真实的 0。
const want = {
  shared: {
    'mist-tide': { 'demo-node-amber': [1, 2, 4, 2], 'demo-node-ivory': [2, 3, 3, 0] },
    cadora: { 'demo-node-amber': [2, 2, 4, 1], 'demo-node-ivory': [0, 1, 3, 2] },
  },
  full: {
    'mist-tide': { 'demo-node-amber': [2, 2, 4, 2], 'demo-node-ivory': [0, 0, 2, 2] },
    cadora: { 'demo-node-amber': [2, 2, 4, 2], 'demo-node-ivory': [2, 2, 2, 0] },
  },
}

async function check(scope, spaces, where) {
  for (const [id, [running, available, slots, others]] of Object.entries(spaces)) {
    const row = scope.locator(`[data-space-share="${id}"]`)
    await expect(row, `${where} · ${id}`).toContainText(`在用 ${running} · 当前可用 ${available} · 空间槽位 ${slots}`)
    await expect(row, `${where} · ${id}`).toContainText(`其他项目占用 ${others}`)
  }
}

try {
  await Promise.all([375, 1280].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375, reducedMotion: 'reduce' })
    for (const [scenario, projects] of Object.entries(want)) {
      for (const [project, spaces] of Object.entries(projects)) {
        const details = await openBoard(page, project, scenario)
        await check(details, spaces, `${width}px ${scenario} 看板 ${project}`)
        if (scenario === 'shared' && project === 'mist-tide') {
          const bot = details.getByRole('listitem').filter({ hasText: '页帆 Bot' })
          await expect(bot).toContainText('份额 2')
          await expect(bot).toContainText('绑定空间 琥珀演示节点')
          // Other projects appear only as a count.
          await expect(details).not.toContainText('cadora')
        }
      }
      const sheet = await openSpaces(page, scenario)
      for (const [project, spaces] of Object.entries(projects)) {
        const panel = sheet.getByRole('region', { name: 'Bot 槽位', exact: true })
          .filter({ has: page.getByRole('button', { name: new RegExp(`^${names[project]}`) }) })
        await check(panel, spaces, `${width}px ${scenario} 空间页 ${project}`)
      }
    }
    await page.close()
  }))
  console.log('ok t816-slot-share-consistent')
} finally {
  await browser.close()
}
