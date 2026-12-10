// Knowledge layer, real server: PM turns a lasting constraint into a rule proposal; the person approves it
// in the inbox; the team commits and merges it; the knowledge page shows it.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
const [base, out, user, password, project, origin] = process.argv.slice(2)
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (m) => m.type() === 'error' && !m.text().includes('401') && problems.push(m.text()))
await page.goto(base + '/')
await page.getByLabel('用户名').fill(user)
await page.getByLabel('密码').fill(password)
await page.getByRole('button', { name: '登录' }).click()
await page.getByText('消息').first().waitFor()

await page.goto(`${base}/#/p/${project}/knowledge`)
await page.getByText('按钮文案不超过四个字').waitFor()
await page.screenshot({ path: `${out}/kn-before.png`, fullPage: true })

await page.goto(`${base}/#/p/${project}/pm`)
await page.getByPlaceholder('告诉 PM 你想做什么…').fill('以后都不要用系统弹窗，提示用页面里的提示条')
await page.keyboard.press('Enter')
await page.getByText('在收件箱里批准').waitFor({ timeout: 20000 })
await page.screenshot({ path: `${out}/kn-pm.png` })

await page.goto(`${base}/#/inbox`)
await page.getByText('知识提案').first().waitFor()
await page.screenshot({ path: `${out}/kn-inbox.png` })
await page.getByRole('button', { name: '写入' }).first().click()

const deadline = Date.now() + 90_000
let merged = ''
while (Date.now() < deadline) {
  try {
    merged = execFileSync('git', ['--git-dir', origin, 'ls-tree', '-r', '--name-only', 'main', '.cadora/rules'], { encoding: 'utf8' })
    if (merged.split('\n').filter(Boolean).length >= 2) break
  } catch {}
  await page.waitForTimeout(1000)
}
if (merged.split('\n').filter(Boolean).length < 2) problems.push('rule not merged: ' + merged)

await page.goto(`${base}/#/p/${project}/knowledge`)
await page.getByText('不要用系统弹窗', { exact: false }).first().waitFor({ timeout: 30000 })
await page.screenshot({ path: `${out}/kn-after.png`, fullPage: true })
await browser.close()
console.log(merged.trim())
console.log(problems.length ? problems.join('\n') : 'no problems')
