// Slots from the Spaces page, against a running control plane with one space joined (and running).
// Usage: node e2e/slots.mjs <baseURL> <outDir> <user> <password>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, user, password] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })).newPage()
const problems = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
const shot = (n) => page.screenshot({ path: `${out}/slots-${n}.png`, fullPage: true })
const check = (ok, what) => ok || problems.push('FAILED: ' + what)

await page.goto(base + '/')
await page.getByLabel('用户名').fill(user)
await page.getByLabel('密码').fill(password)
await page.getByRole('button', { name: '登录' }).click()
await page.goto(base + '/#/spaces')
await page.getByRole('button', { name: '修改' }).click()
const hint = await page.getByText(/^建议 \d+/).textContent()
check(/最多 \d+/.test(hint), 'hint shows recommended and maximum: ' + hint)
const max = Number(hint.match(/最多 (\d+)/)[1])
await shot('1-open')

const input = page.getByLabel('槽位', { exact: true })
for (const bad of [String(max + 1), '0', '-2']) {
  await input.fill(bad)
  check(await page.getByRole('alert').isVisible(), `error shown for ${bad}`)
  check(await page.getByRole('button', { name: '保存' }).isDisabled(), `save disabled for ${bad}`)
}
await input.fill(String(max + 1))
await shot('2-too-many')

const want = Math.min(3, max)
await input.fill(String(want))
await page.getByRole('button', { name: '保存' }).click()
await page.getByText(`的槽位改为 ${want}`).waitFor()
await page.getByText(`槽位 0/${want}`).waitFor()
await shot('3-saved')

await browser.close()
if (problems.length) {
  console.log(problems.join('\n'))
  process.exit(1)
}
console.log('slots ok')
