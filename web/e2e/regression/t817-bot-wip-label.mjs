import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const provided = `${process.env.CADORA_EVIDENCE_DIR}/browser.cjs`
const launch = createRequire(import.meta.url)(existsSync(provided) ? provided : fileURLToPath(new URL('../../../internal/space/browser.cjs', import.meta.url)))
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/cadora/settings?tab=workflow`)
  await expect(page.getByText('单个 Bot 优先持有任务数', { exact: true }).first()).toBeVisible()
  const row = page.getByRole('listitem').filter({ hasText: '单个 Bot 优先持有任务数' })
  await expect(row).toContainText('不限')
  await row.getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('只影响任务优先派给谁，不是硬上限。')
  await page.close()
  console.log('ok t817-bot-wip-label')
} finally { await browser.close() }
