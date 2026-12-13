// Build with VITE_DATA=mock, then run node e2e/t136-hover.mjs dist [screenshot-dir]
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'

const [, , dist = 'dist', out] = process.argv
const browser = await chromium.launch({
  args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [],
})
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  async function point(locator) {
    const { x, y, width, height } = await locator.boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    expect(await locator.evaluate(el => el.matches(':hover'))).toBe(true)
  }
  for (const width of [375, 768, 1280, 1440]) {
    for (const theme of ['light', 'dark']) {
      const shot = name => out && page.screenshot({ path: join(out, `${name}-${theme}-${width}.png`) })
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await page.goto('http://cadora.test/#/p/cc/task/T-28')
      const row = page.locator('a[data-subtask-id="T-25"]')
      await page.mouse.move(0, 0)
      await row.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)
      const arrow = row.locator(':scope > svg')
      const start = (await arrow.boundingBox()).x
      const tip = page.getByRole('tooltip').filter({ hasText: '执行 bot' })
      const idle = await row.evaluate(el => getComputedStyle(el).backgroundColor)
      await point(row)
      await page.waitForTimeout(450)
      await expect(row).toHaveCSS('border-radius', '8px')
      await expect(row).toHaveCSS('cursor', 'pointer')
      await expect(row).not.toHaveCSS('background-color', idle)
      await expect(row).not.toHaveAttribute('data-hover-icon')
      await expect(tip).toHaveCount(0)
      expect((await arrow.boundingBox()).x - start).toBeCloseTo(2)
      await shot('detail')
      const bot = row.locator('[data-icon-hint]')
      for (const target of [bot.locator('svg'), bot.locator('span')]) {
        await point(target)
        await expect(tip).toBeVisible()
        const b = await bot.boundingBox()
        const t = await tip.boundingBox()
        expect(Math.abs(t.x + t.width / 2 - b.x - b.width / 2)).toBeLessThan(2)
        expect(Math.abs(b.y - t.y - t.height)).toBeLessThan(8)
      }
      await shot('bot')
      await point(arrow)
      await expect(tip).toHaveCount(0, { timeout: 150 })

      // Retain coverage of the original mixed-content case even without the old bot label.
      await page.mouse.move(0, 0)
      await row.evaluate(el => {
        const label = document.createElement('span')
        label.className = 'sr-only'
        label.textContent = '执行 bot'
        el.firstElementChild.append(label)
      })
      await point(arrow)
      await expect(row).not.toHaveAttribute('data-hover-icon')
      await expect(row).toHaveCSS('border-radius', '8px')

      await page.goto('http://cadora.test/#/p/cc/group?tab=board')
      const tab = page.locator('[data-lane-tab=todo]')
      const card = page.locator('li[data-task-id="T-28"]')
      await page.locator('[data-lane-tab], li[data-task-id]').first().waitFor()
      if (await tab.isVisible()) await tab.click()
      const toggle = card.locator('[data-subtask-toggle]')
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
      await page.waitForTimeout(450)
      await card.evaluate(el => el.scrollIntoView({ block: 'center' }))
      const child = card.locator('[data-subtask-id="T-25"] > div').first()
      await point(child)
      await expect(child).toHaveCSS('border-radius', '8px')
      await expect(card.getByText('属于 T-28')).toHaveCount(0)
      const c = await card.boundingBox()
      const r = await child.boundingBox()
      expect(r.x + r.width).toBeLessThan(c.x + c.width)
      await page.waitForTimeout(250)
      await shot('board')
      console.log(width, theme, 'passed')
    }
  }
} finally {
  await browser.close()
}
