// cadora: T-683 C2
// One message can @ only one bot: picking a second bot replaces the first and says so, and the message that goes
// out names only the last one (to = that bot, intent = mention).
// Usage: node web/e2e/regression/t665-mention-single.mjs <preview url>
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] ?? process.env.BASE_URL_PREVIEW ?? '').replace(/\/$/, '')
if (!base) {
  console.error('usage: node t665-mention-single.mjs <preview url>')
  process.exit(2)
}
const shots = join(fileURLToPath(new URL('../../../', import.meta.url)), 'artifacts', 'T-683')
mkdirSync(shots, { recursive: true })

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/cadora/group`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  const box = page.getByTestId('composer-frame').locator('textarea')
  const panel = page.getByTestId('mention-panel')
  const capsule = page.getByTestId('mention-selected')

  // First pick: 折纸 Bot.
  await box.click()
  await box.pressSequentially('@折纸')
  await expect(panel.locator('[data-mention-option="cad-dev"]')).toBeVisible({ timeout: 10000 })
  await box.press('Enter')
  await expect(capsule).toContainText('@折纸 Bot')
  await expect(capsule.getByRole('status')).toHaveCount(0)

  // Second pick: 方案师 replaces it, with the one-bot notice.
  await box.pressSequentially('@')
  await expect(panel).toBeVisible()
  await panel.locator('[data-mention-option="cad-plan"]').click()
  await expect(capsule).toHaveCount(1)
  await expect(capsule).toContainText('@方案师')
  await expect(capsule).not.toContainText('@折纸 Bot')
  await expect(capsule.getByRole('status')).toContainText('一条消息只能 @ 一个 bot')
  assert.equal(await capsule.getByRole('button').count(), 1, 'only one removable capsule')
  await page.screenshot({ path: join(shots, 't665-single-1280.png') })

  // Send: the message is addressed to 方案师 only.
  const text = `只 @ 一个 bot ${Date.now()}`
  await box.fill(text)
  await box.press('Enter')
  await expect(capsule).toBeHidden()
  const sent = page.locator('[data-message-id]').filter({ hasText: text }).first()
  await expect(sent).toBeVisible()
  await expect(sent).toContainText('方案师')
  await expect(sent).not.toContainText('折纸 Bot')
  // The mock answers intent=mention with a receipt from the addressed bot only, so exactly one receipt, from 方案师.
  const receipts = page.locator('[data-message-id]').filter({ hasText: '收到，我看到了' }).filter({ hasText: text })
  await expect(receipts).toHaveCount(1, { timeout: 10000 })
  await expect(receipts.first().getByRole('button', { name: /方案师/ })).toBeVisible()
  await expect(receipts.first().getByRole('button', { name: /折纸 Bot/ })).toHaveCount(0)
  console.log('t665-mention-single: ok')
} finally {
  await browser.close()
}
