// cadora: T-816 C2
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

async function checkUnknown(scope, where) {
  for (const [id, slots] of [['demo-node-amber', 4], ['demo-node-ivory', 3]]) {
    const row = scope.locator(`[data-space-share="${id}"]`)
    // 空间槽位 is an existing field and stays known.
    await expect(row, where).toContainText(`在用 未知 · 当前可用 未知 · 空间槽位 ${slots}`)
    await expect(row, where).toContainText('空间还没有上报项目份额')
    await expect(row, where).not.toContainText(/(在用|当前可用) \d/)
  }
}

try {
  await Promise.all([375, 1280].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375, reducedMotion: 'reduce' })
    const details = await openBoard(page, 'mist-tide', 'unknown')
    await checkUnknown(details, `${width}px 看板`)
    const bot = details.getByRole('listitem').filter({ hasText: '页帆 Bot' })
    await expect(bot).toContainText('份额 未知')
    await expect(bot).toContainText('运行 1')

    const sheet = await openSpaces(page, 'unknown')
    const panel = sheet.getByRole('region', { name: 'Bot 槽位', exact: true })
      .filter({ has: page.getByRole('button', { name: /^雾汐标本馆/ }) })
    await checkUnknown(panel, `${width}px 空间页`)
    await panel.getByRole('button', { name: /^雾汐标本馆/ }).click()
    const bots = page.getByRole('dialog', { name: '雾汐标本馆 · Bot 槽位' })
    await expect(bots.getByRole('listitem').filter({ hasText: '页帆 Bot' })).toContainText('份额 未知')
    await page.close()
  }))
  console.log('ok t816-slot-share-unknown')
} finally {
  await browser.close()
}
