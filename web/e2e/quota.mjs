// Run with VITE_DATA=mock. Usage: node e2e/quota.mjs <base-url> <out-dir>
import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'

const [base, out] = process.argv.slice(2)
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    if (base === 'https://mock.local') {
      await page.route('**/*', route => {
        const path = new URL(route.request().url()).pathname
        return route.fulfill({ path: 'dist' + (path === '/' ? '/index.html' : path) })
      })
    }
    await page.clock.install()
    await page.goto(base + '/#/inbox')
    const reset = page.getByRole('button', { name: '解除额度限制' })
    await reset.first().waitFor()
    await page.goto(base + '/#/p/cc/settings')
    await page.getByRole('button').filter({ hasText: '码头' }).first().click()
    const bot = page.getByRole('dialog')
    await bot.getByRole('status').filter({ hasText: '详见 R-88' }).getByRole('button', { name: '解除额度限制' }).waitFor()
    await page.reload()
    await page.goto(`${base}/#/spaces`)
    const note = page.getByRole('status').filter({ hasText: '详见 R-88 日志' })
    await note.waitFor()
    assert.match(await note.innerText(), /Codex.*5 小时窗口.*剩余 0% \/ 上限 100%.*预计.*重置后重试/s)
    assert(await note.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `${out}/quota-${width}.png`, fullPage: true })
    await page.clock.fastForward('02:01:00')
    await note.getByText(/等待重新检测/).waitFor()
    assert.doesNotMatch(await note.innerText(), /重置后重试/)
    await note.getByRole('button', { name: '解除额度限制' }).click()
    await page.locator('[data-sonner-toast]').getByText('已取消额度限制', { exact: true }).waitFor()
    const restored = page.getByRole('status').filter({ hasText: '已取消额度限制' })
    await restored.waitFor()
    assert.match(await restored.innerText(), /demo 于.*已手动取消额度限制/)
    assert(await restored.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
    await page.clock.fastForward(6000)
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${out}/reset-${width}.png`, fullPage: true })
    await restored.getByRole('button', { name: '取消这次解除' }).click()
    await restored.getByText(/，demo 于.*取消这次解除/).waitFor()
    await page.goto(base + '/#/p/cc/task/T-18')
    await page.getByText('已手动取消额度限制', { exact: true }).waitFor()
    await page.close()
  }
} finally {
  await browser.close()
}
