import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'

const base = (process.argv[2] || process.env.BASE_URL_PREVIEW || 'http://127.0.0.1:4173').replace(/\/$/, '')
const provided = `${process.env.CADORA_EVIDENCE_DIR}/browser.cjs`
const launch = createRequire(import.meta.url)(existsSync(provided) ? provided : fileURLToPath(new URL('../../../internal/space/browser.cjs', import.meta.url)))
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/cadora/task/T-91108?mock-slot-shares=full`)
  const reason = page.locator('[role="status"]').filter({ hasText: '空间已用' })
  await expect(reason).toContainText('空间已用')
  await expect(reason.getByRole('button', { name: '让本项目优先' })).toBeVisible()
  await reason.getByRole('button', { name: '让本项目优先' }).click()
  const dialog = page.getByRole('alertdialog', { name: '让本项目优先' })
  await expect(dialog).toContainText('下一个空槽先给本项目')
  await expect(dialog.getByRole('combobox', { name: '优先时长（小时）' })).toContainText('4 小时')
  await dialog.getByRole('button', { name: '让本项目优先' }).click()
  await expect(dialog).toBeHidden()
  const active = page.locator('[data-task-document] [role="status"]')
  await expect(active).toContainText('本项目优先到期时间')
  await expect(active.getByRole('button', { name: '撤销' })).toBeVisible()
  await page.close()
  console.log('ok t817-slot-project-priority')
} finally { await browser.close() }
