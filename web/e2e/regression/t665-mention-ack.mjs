// cadora: T-683 C3
// @ another bot in the group chat → that bot posts a read receipt quoting the message; @ PM → PM answers in the
// group chat as usual (no receipt).
// Usage: node web/e2e/regression/t665-mention-ack.mjs <preview url>
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] ?? process.env.BASE_URL_PREVIEW ?? '').replace(/\/$/, '')
if (!base) {
  console.error('usage: node t665-mention-ack.mjs <preview url>')
  process.exit(2)
}
const shots = join(fileURLToPath(new URL('../../../', import.meta.url)), 'artifacts', 'T-683')
mkdirSync(shots, { recursive: true })

async function mentionAndSend(page, query, optionId, text) {
  const box = page.getByTestId('composer-frame').locator('textarea')
  await box.click()
  await box.pressSequentially(`@${query}`)
  const option = page.getByTestId('mention-panel').locator(`[data-mention-option="${optionId}"]`)
  await expect(option).toBeVisible({ timeout: 10000 })
  await option.click()
  await expect(page.getByTestId('mention-selected')).toBeVisible()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.getByTestId('mention-selected')).toBeHidden()
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(`${base}/#/p/cadora/group`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  const rows = page.locator('[data-message-id]')

  // @ another bot: one receipt from that bot, quoting the original message.
  const toBot = `请看一下批次筛选 ${Date.now()}`
  await mentionAndSend(page, '折纸', 'cad-dev', toBot)
  const receipt = rows.filter({ hasText: '收到，我看到了' }).filter({ hasText: toBot })
  await expect(receipt).toHaveCount(1, { timeout: 10000 })
  await expect(receipt.getByRole('button', { name: /折纸 Bot/ }).first()).toBeVisible()
  await expect(receipt).toContainText('这条不会打断它')
  await page.screenshot({ path: join(shots, 't665-ack-bot-1280.png') })

  // @ PM: PM replies in this group chat; no read receipt for it.
  const toPm = `帮我看看今天还有哪些待开发 ${Date.now()}`
  await mentionAndSend(page, '薄荷', 'cad-pm', toPm)
  const sent = rows.filter({ hasText: toPm }).first()
  await expect(sent).toBeVisible()
  await expect(sent).toContainText('薄荷 PM')
  const sentId = await sent.getAttribute('data-message-id')
  // Something from PM appears after the sent message.
  await expect.poll(async () => page.evaluate((id) => {
    const all = [...document.querySelectorAll('[data-message-id]')]
    const i = all.findIndex((el) => el.getAttribute('data-message-id') === id)
    return i >= 0 && all.slice(i + 1).some((el) => el.textContent.trim() !== '')
  }, sentId), { timeout: 15000 }).toBe(true)
  // PM's own text reply (the mock PM turn ends with 「有新的情况我会在这里跟你说」), exactly once, in this group chat.
  const pmReply = rows.filter({ hasText: '有新的情况我会在这里跟你说' })
  await expect(pmReply.last()).toBeVisible({ timeout: 30000 })
  await expect.poll(() => page.evaluate((id) => {
    const all = [...document.querySelectorAll('[data-message-id]')]
    const i = all.findIndex((el) => el.getAttribute('data-message-id') === id)
    return all.slice(i + 1).filter((el) => el.textContent.includes('有新的情况我会在这里跟你说')).length
  }, sentId), { timeout: 30000 }).toBe(1)
  await expect(page).toHaveURL(/#\/p\/cadora\/group/)
  await expect(rows.filter({ hasText: '收到，我看到了' }).filter({ hasText: toPm })).toHaveCount(0)
  await page.screenshot({ path: join(shots, 't665-ack-pm-1280.png') })
  console.log('t665-mention-ack: ok')
} finally {
  await browser.close()
}
