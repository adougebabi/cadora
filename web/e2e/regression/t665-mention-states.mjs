// cadora: T-683 C5
// The @ panel never shows blank: no candidates → empty-state copy; candidates request fails → error copy and a retry.
// Usage: node web/e2e/regression/t665-mention-states.mjs <preview url>
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const browser = await chromium.launch()

const base = (process.argv[2] ?? process.env.BASE_URL_PREVIEW ?? '').replace(/\/$/, '')
if (!base) {
  console.error('usage: node t665-mention-states.mjs <preview url>')
  process.exit(2)
}
const shots = join(fileURLToPath(new URL('../../../', import.meta.url)), 'artifacts', 'T-683')
mkdirSync(shots, { recursive: true })

async function openPanel(width, query) {
  const mobile = width < 768
  // A fresh context per state: drafts and the candidates cache must not carry over.
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, hasTouch: mobile, reducedMotion: 'reduce' })
  const page = await context.newPage()
  await page.goto(`${base}/#/p/cadora/group${query}`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  const box = page.getByTestId('composer-frame').locator('textarea')
  await box.click()
  await box.pressSequentially('@')
  const panel = page.getByTestId('mention-panel')
  await expect(panel).toBeVisible()
  return { page, box, panel, close: () => context.close() }
}

try {
  for (const width of [390, 1280]) {

    // Empty: the documented copy, no options, nothing blank.
    {
      const { page, panel, close } = await openPanel(width, '?mentions=empty')
      await expect(panel).toContainText('这个群聊里现在没有可 @ 的 bot')
      assert.equal(await panel.locator('[role=option]').count(), 0)
      await page.screenshot({ path: join(shots, `t665-empty-${width}.png`) })
      await close()
    }

    // Error: reason plus a retry entry; retrying loads the list.
    {
      const { page, panel, close } = await openPanel(width, '?mentions=error')
      const alert = panel.getByRole('alert')
      await expect(alert).toBeVisible({ timeout: 20000 })
      await expect(alert).toContainText('没拿到可 @ 的 bot 列表')
      const retry = alert.getByRole('button', { name: '重新加载' })
      await expect(retry).toBeVisible()
      await page.screenshot({ path: join(shots, `t665-error-${width}.png`) })
      await retry.click()
      await expect(panel.locator('[role=option]').first()).toBeVisible({ timeout: 10000 })
      await expect(panel.getByRole('alert')).toHaveCount(0)
      await close()
    }

    // Filter with no match: says so instead of an empty box.
    {
      const { box, panel, close } = await openPanel(width, '')
      await box.pressSequentially('不存在的名字')
      await expect(panel).toContainText('没有名字包含「不存在的名字」的 bot')
      await close()
    }
  }
  console.log('t665-mention-states: ok')
} finally {
  await browser.close()
}
