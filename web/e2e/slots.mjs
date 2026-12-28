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
// Cadora Iris 调整并发 (G 14): steppers bounded by the space's maximum.
await page.getByRole('button', { name: /并发设置/ }).click()
const dialog = page.getByRole('dialog', { name: '调整并发' })
await dialog.waitFor()
const hint = await dialog.getByText(/^节点上限为 \d+/).textContent()
const max = Number(hint.match(/节点上限为 (\d+)/)[1])
await shot('1-open')

const more = dialog.getByRole('button', { name: '增加Bot 槽位' })
const less = dialog.getByRole('button', { name: '减少Bot 槽位' })
while (await more.isEnabled()) await more.click()
check(Number(await dialog.locator('output').first().textContent()) === max, `stepper stops at ${max}`)
await shot('2-max')
while (await less.isEnabled()) await less.click()
check(Number(await dialog.locator('output').first().textContent()) === 1, 'stepper stops at 1')

const want = Math.min(3, max)
for (let i = 1; i < want; i++) await more.click()
await dialog.getByRole('button', { name: '保存设置' }).click()
await page.getByText('并发已更新').waitFor()
await page.getByText(`槽位 0/${want}`).waitFor()
await shot('3-saved')

await browser.close()
if (problems.length) {
  console.log(problems.join('\n'))
  process.exit(1)
}
console.log('slots ok')
