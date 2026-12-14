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
    await page.goto(`${base}/#/spaces`)
    const note = page.getByRole('status').filter({ hasText: 'API 引擎已限流' })
    await note.waitFor()
    assert.match(await note.innerText(), /API 引擎.*每分钟最多 60 次请求，剩余 0 次.*手动重试/s)
    assert(await note.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `${out}/quota-${width}.png`, fullPage: true })
    await note.getByRole('button', { name: '解除额度限制' }).click()
    await page.getByText('已取消额度限制').waitFor()
    await note.waitFor({ state: 'hidden' })
    await page.getByText(/引擎日志/).first().click()
    await page.getByText(/API 引擎 · demo 于.*解除额度限制/).waitFor()
    // One-time lift (T-304): nothing to revoke afterwards; only the toast says 已取消额度限制.
    assert.equal(await page.getByText('取消这次解除').count(), 0)
    await page.clock.fastForward(6000)
    await page.screenshot({ path: `${out}/reset-${width}.png`, fullPage: true })
    await page.goto(base + '/?quota=retry#/spaces')
    await note.getByRole('button').click()
    await note.getByText(/重试仍受限/).waitFor()
    await note.getByRole('button', { name: '解除额度限制' }).click()
    await note.waitFor({ state: 'hidden' })
    await page.getByText(/引擎日志/).first().click()
    assert.equal(await page.getByText(/API 引擎 · demo 于.*解除额度限制/).count(), 2)
    await page.close()
  }
} finally {
  await browser.close()
}
