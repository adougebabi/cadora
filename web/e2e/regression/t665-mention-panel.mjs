// cadora: T-683 C1
// cadora: T-683 C2
// cadora: T-683 C3
// cadora: T-683 C4
// Group-chat @ panel: candidates only, filtering, keyboard, one-bot capsule, request shape, read receipt, PM chat has no panel.
// Usage: node web/e2e/regression/t665-mention-panel.mjs <preview url>
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] ?? process.env.BASE_URL_PREVIEW ?? '').replace(/\/$/, '')
if (!base) {
  console.error('usage: node t665-mention-panel.mjs <preview url>')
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

  // C1: @ at the start opens the panel with only the on-duty bots (PM first, idle ones included, offline/disabled absent).
  await box.click()
  await box.pressSequentially('@')
  await expect(panel).toBeVisible()
  const options = panel.locator('[role=option]')
  await expect(options.first()).toBeVisible()
  const ids = await options.evaluateAll((els) => els.map((el) => el.getAttribute('data-mention-option')))
  assert.equal(ids[0], 'cad-pm', `PM should be first, got ${ids.join(',')}`)
  assert.ok(ids.includes('cad-plan'), 'idle on-duty bot 方案师 should be listed')
  for (const gone of ['cad-offline', 'cad-qa-2', 'cad-design-2']) assert.ok(!ids.includes(gone), `${gone} is unavailable and must not be listed`)
  // Status is words, not color: 空闲 / 在做 T-xxx / 未知.
  await expect(panel.locator('[data-mention-option="cad-plan"] [data-mention-status]')).toHaveText('空闲')
  await expect(panel.locator('[data-mention-option="cad-dev"] [data-mention-status]')).toHaveText('在做 T-91048')
  await page.screenshot({ path: join(shots, 't665-panel-1280.png') })

  // Esc closes; @ inside a word does not open; @ after a space does.
  await box.press('Escape')
  await expect(panel).toBeHidden()
  await box.fill('')
  await box.pressSequentially('mail@x')
  await expect(panel).toBeHidden()
  await box.fill('')
  await box.pressSequentially('你好 @折')
  await expect(panel).toBeVisible()
  await expect(options).toHaveCount(1)
  await expect(options.first()).toHaveAttribute('data-mention-option', 'cad-dev')

  // Keyboard: Enter picks the active option and leaves a capsule; the @query is removed from the text.
  await box.press('Enter')
  await expect(panel).toBeHidden()
  const capsule = page.getByTestId('mention-selected')
  await expect(capsule).toContainText('@折纸 Bot')
  await expect(box).toHaveValue('你好 ')

  // C2: picking another bot replaces it and says one message can only @ one bot.
  await box.pressSequentially('@')
  await expect(panel).toBeVisible()
  await box.press('ArrowDown')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await box.press('ArrowUp')
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
  const target = 'cad-plan'
  await panel.locator(`[data-mention-option="${target}"]`).click()
  await expect(capsule).toContainText('@方案师')
  await expect(capsule).not.toContainText('@折纸 Bot')
  await expect(capsule.getByRole('status')).toContainText('一条消息只能 @ 一个 bot')
  await page.screenshot({ path: join(shots, 't665-replace-1280.png') })

  // The capsule is removable, and can be picked again.
  await capsule.getByRole('button', { name: /移除 @方案师/ }).click()
  await expect(capsule).toBeHidden()
  await box.pressSequentially('@方案')
  await box.press('Enter')
  await expect(capsule).toContainText('@方案师')

  // C2/C3: sending carries exactly one `to` and intent=mention; the bot answers with a read receipt quoting it.
  await box.fill('请看一下 T-60 的拆分')
  await box.press('Enter')
  await expect(capsule).toBeHidden()
  const sent = page.locator('[data-message-id]').filter({ hasText: '请看一下 T-60 的拆分' }).last()
  await expect(sent).toBeVisible()
  const sentId = await sent.getAttribute('data-message-id')
  // The sent bubble names the bot once (capsule from `to`), not twice.
  await expect(sent).toContainText('方案师')
  const receipt = page.locator('[data-message-id]').filter({ hasText: '收到，我看到了' }).filter({ hasText: '请看一下 T-60 的拆分' })
  await expect(receipt).toBeVisible({ timeout: 10000 })
  await expect(receipt).toContainText('请看一下 T-60 的拆分') // quotes the original message
  assert.notEqual(await receipt.getAttribute('data-message-id'), sentId)
  // The mock only answers with this receipt for intent=mention addressed to that bot (task-page steer gets a
  // streamed reply instead), so the receipt's author proves the request carried to=cad-plan and intent=mention.
  await expect(receipt.getByRole('button', { name: /方案师/ })).toBeVisible()
  await expect(page.locator('[data-message-id]').filter({ hasText: '已作为补充说明' })).toHaveCount(0)
  await page.screenshot({ path: join(shots, 't665-receipt-1280.png') })

  // C4: the PM direct chat has no @ panel.
  await page.goto(`${base}/#/p/cadora/pm`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  const pmBox = page.getByTestId('composer-frame').locator('textarea')
  await pmBox.click()
  await pmBox.pressSequentially('@')
  await page.waitForTimeout(300)
  assert.equal(await page.getByTestId('mention-panel').count(), 0, 'PM chat must not show the @ panel')
  console.log('t665-mention-panel: ok')
} finally {
  await browser.close()
}
