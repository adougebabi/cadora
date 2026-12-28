// cadora: T-816 C3
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const provided = `${process.env.CADORA_EVIDENCE_DIR}/browser.cjs`
const launch = createRequire(import.meta.url)(existsSync(provided) ? provided
  : fileURLToPath(new URL('../../../internal/space/browser.cjs', import.meta.url)))
const browser = await launch()

try {
  await Promise.all([375, 1280].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375, reducedMotion: 'reduce' })
    await page.goto(`${base}/#/spaces?mock-slot-shares=shared`)
    await page.getByRole('button', { name: /并发设置/ }).click({ timeout: 15_000 })
    await page.getByRole('dialog', { name: '并发设置' }).getByRole('button', { name: '调整', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: '调整并发' })
    const note = dialog.getByRole('region', { name: '槽位说明' })
    await expect(note, `${width}px`).toBeVisible()
    await expect(note).toContainText('槽位数就是这台空间同时跑的任务数')
    const uses = note.getByRole('definition')
    await expect(note.getByRole('term')).toHaveText(['占槽位', '不占槽位'])
    await expect(uses.first()).toContainText(/命令行引擎和 API 引擎.*验收.*同时验收数/)
    await expect(uses.last()).toContainText(/PM 对话.*合并.*独立/)
    await expect(dialog).not.toContainText(/全局上限|全局并发|项目上限|总上限/)
    // The steppers still work next to the note.
    const slots = dialog.getByRole('group', { name: 'Bot 槽位', exact: true })
    await expect(slots.locator('output')).toHaveText('4')
    await slots.getByRole('button', { name: '增加Bot 槽位' }).click()
    await expect(slots.locator('output')).toHaveText('5')
    await page.close()
  }))
  console.log('ok t816-slot-concurrency-note')
} finally {
  await browser.close()
}
