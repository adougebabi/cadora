// cadora: T-816 C4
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

async function assertFits(page, scope, where) {
  await expect(scope.locator('[data-space-share]').first()).toBeVisible()
  const wide = await scope.evaluate(root => {
    const bounds = root.getBoundingClientRect()
    const rows = [...root.querySelectorAll('[data-space-share], [data-space-share] *, li, li *')]
    const out = rows.filter(el => {
      const box = el.getBoundingClientRect()
      return box.width > 0 && !el.closest('.sr-only') && (box.right > bounds.right + 1 || box.left < bounds.left - 1)
    }).map(el => el.textContent.trim().slice(0, 40))
    const doc = document.scrollingElement
    if (doc.scrollWidth > doc.clientWidth) out.push(`document ${doc.scrollWidth} > ${doc.clientWidth}`)
    if (root.scrollWidth > root.clientWidth) out.push(`容器 ${root.scrollWidth} > ${root.clientWidth}`)
    if (bounds.right > innerWidth + 1 || bounds.left < -1) out.push(`容器超出视口 ${bounds.left}..${bounds.right}`)
    return out
  })
  expect(wide, `${where} 横向溢出`).toEqual([])
}

try {
  await Promise.all([375, 768, 1280].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width <= 768, reducedMotion: 'reduce' })
    for (const scenario of ['shared', 'unknown']) {
      const details = await openBoard(page, 'mist-tide', scenario)
      await assertFits(page, details, `${width}px ${scenario} 看板`)
      // Merge slots keep their own table and numbers.
      const merge = details.getByRole('region', { name: '合并槽位', exact: true })
      await expect(merge.getByRole('row', { name: /琥珀演示节点/ }).getByRole('cell')).toHaveText(['1/1', '2'])
      await expect(merge.getByRole('row', { name: /白砂演示节点/ }).getByRole('cell')).toHaveText(['0/1', '0'])
      const trigger = page.getByRole('region', { name: 'Bot 槽位', exact: true }).getByRole('button')
      const title = trigger.getByText('Bot 槽位', { exact: true })
      expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth), `${width}px 摘要标题被截断`).toBe(true)
      await page.keyboard.press('Escape')
      await expect(details).toBeHidden()
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')

      const sheet = await openSpaces(page, scenario)
      await assertFits(page, sheet, `${width}px ${scenario} 空间页`)
    }
    // Merges count only as merge slots: the summary's 运行中 equals the sum of 在用.
    for (const [scenario, running, usage] of [['mixed', 2, ['1/1', '3']], ['merge-only', 0, ['1/1', '1']], ['ordinary-only', 2, ['0/1', '0']]]) {
      await page.goto('about:blank')
      await page.goto(`${base}/#/p/mist-tide/group?tab=board&t697-slots=${scenario}`)
      const trigger = page.getByRole('region', { name: 'Bot 槽位', exact: true }).getByRole('button')
      await expect(trigger, `${width}px ${scenario}`).toContainText(`运行中 ${running} ·`, { timeout: 15_000 })
      await trigger.click()
      const details = page.getByRole('dialog', { name: 'Bot 槽位详情' })
      await expect(details.getByRole('region', { name: '合并槽位', exact: true }).getByRole('row', { name: /琥珀演示节点/ }).getByRole('cell'),
        `${width}px ${scenario}`).toHaveText(usage)
      const shares = await details.locator('[data-space-share]').allTextContents()
      expect(shares.reduce((sum, text) => sum + Number(text.match(/在用 (\d+)/)[1]), 0), `${width}px ${scenario} 在用合计`).toBe(running)
    }
    await page.close()
  }))
  console.log('ok t816-slot-share-widths')
} finally {
  await browser.close()
}
