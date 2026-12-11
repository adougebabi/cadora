// T-20 check against the mock data (VITE_DATA=mock): the design reason in the task detail, the
// "跳过设计" button, its confirm dialog, and the skip record afterwards.
// Usage: node e2e/t20-skip-design.mjs <baseURL> <outDir>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, width = '390'] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: Number(width), height: 844 }, deviceScaleFactor: 2 })).newPage()
const problems = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
const shot = (n) => page.screenshot({ path: `${out}/t20-${n}.png`, fullPage: true })
const seen = (loc, ms = 5000) => loc.waitFor({ timeout: ms }).then(() => true, () => false)
const expect = async (cond, what) => { if (!(await cond)) { problems.push('FAILED: ' + what); await shot('fail-' + what.replace(/\W+/g, '-')) } else console.log('ok -', what) }

// C1: the reason shows on the dev task waiting for its design.
await page.goto(base + '/#/p/cc/task/T-23')
await expect(seen(page.getByText('有新页面（收藏夹）和新交互')), 'C1 design reason shown')
const btn = page.getByRole('button', { name: '跳过设计' })
await expect(seen(btn), 'skip button shown')
await expect(btn.isEnabled(), 'skip button enabled while the design is open')
await shot('1-before')

// C2: confirm, then the task is ready with no dependency on the design.
await btn.click()
await expect(seen(page.getByRole('dialog').getByText('跳过 T-23 的设计？')), 'confirm dialog')
await shot('2-confirm')
await page.getByRole('dialog').getByRole('button', { name: '跳过设计' }).click()
await expect(seen(page.getByText('me 跳过了设计')), 'C4 skip record on the dev task')
await expect(page.getByRole('button', { name: '跳过设计' }).count().then((n) => n === 0), 'button gone after skip')
await expect(seen(page.getByText('待开发').first()), 'C2 dev task is ready')
await shot('3-after')

// The design task shows it was canceled by the skip.
await page.goto(base + '/#/p/cc/task/T-22')
await expect(seen(page.getByText('me 跳过了设计')), 'C4 skip record on the design task')
await expect(seen(page.getByText('已取消').first()), 'design task canceled')
await shot('4-design-task')

await browser.close()
if (problems.length) { console.log(problems.join('\n')); process.exit(1) }
console.log('all good')
