// VITE_DATA=mock pnpm build && node e2e/t87-drawers.mjs ../artifacts/T-87
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const browser = await chromium.launch({ args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote'] : [] })
try {
  for (const width of [375, 768, 1440]) {
    const mobile = width < 1024
    const height = width === 375 ? 812 : 960
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' })
    await page.route('http://cadora.test/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
    })
    await page.goto('http://cadora.test/#/p/cc/task/T-19')
    const cdp = await page.context().newCDPSession(page)
    for (const [name, label] of [['trace', '查看 Trace 日志'], ['menu', '更多操作']]) {
      const trigger = page.getByRole('button', { name: label, exact: true })
      const popup = page.getByRole(!mobile && name === 'menu' ? 'menu' : 'dialog')
      async function open() {
        await trigger.click()
        await expect(popup).toBeVisible()
        await popup.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
      }
      await open()
      if (name === 'trace') await expect(popup.locator('pre')).toContainText('准备工作区')
      else await expect(popup).not.toContainText('跳过此步')
      const box = await popup.boundingBox()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], name + '-' + width + '.png') })

      if (mobile) {
        // C1–C3 · C-03, U-39, U-48, U-74
        expect(box.width).toBe(width)
        expect(box.y + box.height).toBeCloseTo(height, 0)
        const close = popup.getByRole('button', { name: '关闭', exact: true })
        const target = await close.boundingBox()
        expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44)
        const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', {
          type, touchPoints: y ? [{ x: width / 2, y }] : [],
        })
        const start = box.y + 9
        await touch('touchStart', start)
        for (let i = 1; i <= 10; i++) await touch('touchMove', start + (height - start - 4) * i / 10)
        await touch('touchEnd')
        await expect(popup).toHaveCount(0)
        await open()
        await page.touchscreen.tap(20, 60)
        await expect(popup).toHaveCount(0)
        await open()
        await close.tap()
        await expect(popup).toHaveCount(0)
        await open()
      } else {
        // C4 · U-56, U-74
        expect(box.width).toBeLessThan(width / 2)
        if (name === 'trace') expect(box.y + box.height / 2).toBeCloseTo(height / 2, 0)
        else expect(box.y).toBeLessThan(height / 2)
      }
      await page.keyboard.press('Escape')
      await expect(popup).toHaveCount(0)
      await expect(trigger).toBeFocused()
      console.log(width, name, 'OK')
    }
    await page.close()
  }
} finally {
  await browser.close()
}
