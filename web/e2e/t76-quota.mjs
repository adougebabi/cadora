// T-76 quota usage per bot. Run against VITE_DATA=mock: node e2e/t76-quota.mjs <base-url> <out-dir>
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const [base, out] = process.argv.slice(2)
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

try {
  for (const theme of ['light', 'dark']) {
    for (const width of [375, 768]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
      page.setDefaultTimeout(20000)
      await page.addInitScript(t => localStorage.setItem('theme', t), theme)

      // C3: project settings list each subscription account with every bot's own consumption.
      await page.goto(`${base}/#/p/cc/settings`, { waitUntil: 'domcontentloaded' })
      const section = page.locator('section').filter({ has: page.getByRole('heading', { name: '额度用量（按订阅账号）' }) })
      await section.getByText('Mac mini 上的 Claude Code').waitFor()
      const claude = section.locator('div.rounded-xl').filter({ hasText: 'Mac mini 上的 Claude Code' })
      await expect(claude.getByRole('table')).toContainText('小克')
      await expect(claude.getByRole('table')).toContainText('阿绘')
      await expect(claude).toContainText('占已知用量')
      await expect(claude.getByRole('meter').first()).toHaveAttribute('aria-valuenow', '42')
      const codex = section.locator('div.rounded-xl').filter({ hasText: 'VPS-A 上的 Codex' })
      await expect(codex).toContainText('额度余量未知')
      await expect(codex).toContainText('本地估算')
      await expect(codex.getByRole('table')).toContainText('Codex Bot')
      expect(await noOverflow(page)).toBe(true)
      await section.scrollIntoViewIfNeeded()
      await section.screenshot({ path: join(out, `project-quota-${theme}-${width}.png`) })

      // C1 + C2: the bot sheet shows its window, its usage, unknown with a reason, and limit evidence.
      await page.getByRole('button', { name: /码头/ }).first().click()
      const card = page.locator('section[aria-labelledby]').filter({ hasText: 'Codex · 以引擎返回为准' })
      await card.getByText('统计时间窗').first().waitFor()
      await expect(card).toContainText(/近 5 小时（.+ – .+）/)
      await expect(card).toContainText('其中 1 次引擎没返回用量')
      await expect(card).toContainText('Codex 因额度不足提前结束，没有返回 token 用量')
      await expect(card.getByRole('list').last()).toContainText('R-88')
      await expect(card.getByRole('list').last()).toContainText('本地估算')
      await card.getByText('查看原始信息').first().click()
      await expect(card).toContainText("You've hit your usage limit")
      expect(await noOverflow(page)).toBe(true)
      await card.scrollIntoViewIfNeeded()
      await card.screenshot({ path: join(out, `bot-quota-${theme}-${width}.png`) })

      // Switching the window keeps the old numbers until the new ones arrive; 7 days reaches older evidence.
      await card.getByRole('radio', { name: '7 天' }).click()
      await expect(card).toContainText('近 7 天')
      await page.keyboard.press('Escape')

      // A bot whose only run in the window reported nothing reads 未知, not 0.
      await page.goto(`${base}/#/p/cc/settings`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: /阿绘/ }).first().click()
      const design = page.locator('section[aria-labelledby]').filter({ hasText: 'Claude Code · 以引擎返回为准' })
      await design.getByText('统计时间窗').first().waitFor()
      await expect(design.getByRole('table')).toContainText('未知')
      await page.close()
    }
  }

  // C4: a query that times out says so and offers a retry; the rest of the page still works.
  const page = await browser.newPage({ viewport: { width: 375, height: 900 } })
  await page.goto(`${base}/?quota=timeout#/p/cc/settings`, { waitUntil: 'domcontentloaded' })
  const alert = page.getByRole('alert').filter({ hasText: '用量查询超时' })
  await alert.waitFor()
  await expect(alert.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(page.getByText('每天预算').or(page.getByText('预算')).first()).toBeVisible()
  await alert.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(out, 'quota-timeout-375.png') })
  await page.close()
} finally {
  await browser.close()
}
console.log('t76 quota ok')
