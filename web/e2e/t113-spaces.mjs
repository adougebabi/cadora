// VITE_DATA=mock pnpm build && node e2e/t113-spaces.mjs ../artifacts/T-113
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ args: ['--single-process', '--no-zygote', '--disable-gpu'] })
try {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const status = [...document.querySelectorAll('[role="status"]')].find(el => el.textContent.includes('正在读取空间占用'))
      if (!status) return
      window.inlineLoading = !status.parentElement.querySelector('[data-slot="skeleton"]') && status.getBoundingClientRect().height < 50
      observer.disconnect()
    })
    observer.observe(document, { subtree: true, childList: true })
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('http://cadora.test/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 1060 })
    await page.goto(`http://cadora.test/?width=${width}#/spaces`)
    const section = name => page.locator('article').filter({ hasText: name }).getByRole('region', { name: '资源占用' })
    const usage = section('VPS-A')
    // C1/C2 — U-15, U-18, C-06
    await expect(usage).toContainText('8.6 GB')
    expect(await page.evaluate(() => window.inlineLoading)).toBe(true)
    await expect(usage).toContainText('2.1 GB')
    await expect(usage.locator('li')).toHaveCount(5)
    await expect(usage.locator('li').first()).toContainText('work/R-88')
    await expect(usage.locator('li').first()).toContainText('753 MB')
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (out) await page.screenshot({ timeout: 90000, path: join(out, `${name}-${width}.png`) })
    }
    await shot('spaces')
    // C3 — C-01, A-01, U-74
    const start = usage.getByRole('button', { name: '立即清理' })
    await start.click()
    await expect(usage.getByText('确认清理')).toBeVisible()
    await shot('confirm')
    await page.keyboard.press('Escape')
    await expect(start).toBeFocused()
    await expect(usage.locator('li')).toHaveCount(5)
    await start.click()
    await usage.getByText('确认清理').click()
    // C4/C5 — C-08, U-34
    await expect(usage).toContainText('本次释放 439 MB')
    await expect(usage.locator('li')).toHaveCount(4)
    await expect(usage).toContainText('1.7 GB')
    await shot('result')
    await start.click()
    await usage.getByText('确认清理').click()
    await expect(usage).toContainText('本次释放 0 B')
    const mac = section('Mac')
    await expect(mac).toContainText('内存占用未知')
    await mac.getByText('立即清理').click()
    await mac.getByText('确认清理').click()
    await expect(mac).toContainText('本次释放 未知')
    expect(errors).toEqual([])
    console.log(width, 'OK')
  }
} finally {
  await browser.close()
}
