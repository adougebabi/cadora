// cadora: T-551 C2
// Project settings «额度与用量»: instance count, the runs-free count, the 5 小时 / 24 小时 / 7 天 window switch and one row per
// engine instance. A row opens the instance's bots (input / output tokens with share, run count), today's spend and last activity.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/settings?tab=quota`)
    const section = page.getByRole('region', { name: '引擎实例用量' })
    const rows = section.getByRole('listitem').getByRole('button')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })

    const count = await rows.count()
    await expect(section.getByText(`${count} 个实例`)).toBeVisible()
    await expect(section.getByText(/近 24h 无运行 \d+/)).toBeVisible()
    const windows = section.getByRole('radiogroup', { name: '时间窗' })
    for (const name of ['5 小时', '7 天', '24 小时']) {
      await windows.getByRole('radio', { name }).click()
      await expect(windows.getByRole('radio', { name })).toBeChecked()
    }

    let idleCount = 0
    for (let i = 0; i < count; i++) {
      const label = `row ${i} at ${width}`
      await expect(rows.nth(i), `space · engine name and status on ${label}`).toHaveText(/\S+ · \S+.*(正常|受限|未知)$/s)
      await rows.nth(i).click()
      const detail = page.getByRole('dialog')
      await expect(detail.getByRole('heading', { name: /\S+ · \S+/ }).first()).toBeVisible()
      await expect(detail.locator('article')).toContainText(/正常|额度受限|额度余额未知/)
      const idle = detail.getByText('这段时间没有 Bot 运行')
      await expect(detail.locator('table').or(idle)).toBeVisible()
      if (await idle.count()) idleCount++
      else {
        await expect(detail.locator('thead')).toContainText('输入 / 输出 token')
        const bot = (await detail.locator('tbody tr').first().innerText()).replace(/\s+/g, ' ')
        assert.match(bot, /\/.*\d+%.*\d+ 次/, `tokens, share and runs on ${label}: ${bot}`)
      }
      const foot = (await detail.locator('dl').first().innerText()).replace(/\s+/g, ' ')
      assert.match(foot, /今日花费 (\$\d+\.\d{2}|未知)/, `today's spend on ${label}: ${foot}`)
      assert.match(foot, /最近活动 \S/, `last activity on ${label}: ${foot}`)
      await page.keyboard.press('Escape')
      await expect(detail).toHaveCount(0)
    }
    await expect(section.getByText(`近 24h 无运行 ${idleCount}`), 'the runs-free count matches the rows without runs').toBeVisible()
    await page.close()
  }
} finally {
  await browser.close()
}
console.log('t551-quota-grid: ok')
