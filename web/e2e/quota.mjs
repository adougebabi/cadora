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
    await page.clock.install()
    await page.goto(`${base}/#/spaces`)
    const note = page.getByRole('status').filter({ hasText: '详见 R-88 日志' })
    await note.waitFor()
    assert.match(await note.innerText(), /Codex.*5 小时窗口.*剩余 0% \/ 上限 100%.*预计.*重置后重试/s)
    assert(await note.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `${out}/quota-${width}.png`, fullPage: true })
    await page.clock.fastForward('02:01:00')
    await note.getByText(/等待重新检测/).waitFor()
    assert.doesNotMatch(await note.innerText(), /重置后重试/)
    await page.close()
  }
} finally {
  await browser.close()
}
