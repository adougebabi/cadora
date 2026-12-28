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
  await page.goto(`${base}/#/p/mist-tide/task/T-91026?mock-slot-shares=space-full`)
  const reason = page.locator('[role="status"]').filter({ hasText: '空间已用' })
  await expect(reason).toContainText('空间已用')
  await expect(reason.getByText('调整槽位', { exact: true })).toBeVisible()
  await expect(reason.getByRole('button', { name: '让本项目优先' })).toHaveCount(0)
  await page.close()
  console.log('ok t817-slot-space-full')
} finally { await browser.close() }
