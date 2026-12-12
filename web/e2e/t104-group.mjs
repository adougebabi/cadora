// VITE_DATA=mock pnpm build && node e2e/t104-group.mjs ../artifacts/T-104
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ args: ['--single-process', '--no-zygote'] })
try {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'UTC' })
  await page.clock.setFixedTime(new Date('2026-12-12T14:00:00Z'))
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  const row = id => page.locator(`[data-message-id="${id}"]`)
  const bounds = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON())
  const checkWidth = async () => {
    const oversized = await page.locator('html, [role=tabpanel], [role=log], [data-message-id], article, [data-slot=message-bubble], p').evaluateAll(
      nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.outerHTML.slice(0, 120)))
    expect(oversized).toEqual([])
  }
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 960 })
    await page.goto('http://cadora.test/#/p/ael/group')
    await expect(row('a8')).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    // C1–C4 / C-20, U-01
    await expect(row('a4')).toContainText('开发-1')
    await expect(row('a4').locator('.bot-avatar')).toHaveCount(1)
    await expect(row('a5')).not.toContainText('开发-1')
    await expect(row('a5').locator('.bot-avatar')).toHaveCount(0)
    await expect(row('a6').locator('.bot-avatar')).toHaveCount(0)
    await expect(row('a7').locator('.bot-avatar')).toHaveCount(1)
    const first = await bounds(row('a4').locator('[data-slot=message-bubble]'))
    expect(first.x).toBeLessThan(width / 3)
    expect((await bounds(row('a5').locator('[data-slot=message-bubble]'))).x).toBe(first.x)
    expect((await bounds(row('a6').locator('[data-slot=message-bubble]'))).right).toBe((await bounds(row('a6'))).right)
    const date = page.locator('[role=log] time:not([title])')
    await expect(date).toHaveCount(1)
    const rect = await bounds(date)
    const container = await bounds(row('a4'))
    expect(Math.abs(rect.x + rect.width / 2 - container.x - container.width / 2)).toBeLessThan(2)
    // C5–C6 / U-16, U-39, U-71
    await expect(row('a5').getByText('展开详情')).toHaveCount(0)
    await expect(row('a7')).not.toContainText('rules.md')
    await expect(row('a8').getByText('展开详情')).toBeVisible()
    await checkWidth()
    if (out) await page.screenshot({ path: join(out, `chat-${width}.png`) })
    for (const id of ['a7', 'a8']) {
      const height = (await bounds(row(id))).height
      await row(id).getByText('展开详情').click()
      if (id === 'a7') await expect(row(id)).toContainText('rules.md')
      expect((await bounds(row(id))).height).toBeGreaterThan(height)
      await checkWidth()
      await row(id).getByText('收起').click()
      expect((await bounds(row(id))).height).toBe(height)
    }
    console.log(width, 'C1–C6 passed')
  }
} finally {
  await browser.close()
}
