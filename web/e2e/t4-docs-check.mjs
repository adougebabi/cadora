// End-to-end check for T-4: the access check flags a repository without CLAUDE.md or .cadora/direction.md, asks
// for pnpm on an npm project, and "让 PM 起草一份" puts a PM-drafted knowledge proposal in the inbox.
// Usage: node e2e/t4-docs-check.mjs <baseURL> <outDir> <user> <password> <projectId>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, user, password, pid] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage()
const problems = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
page.on('console', (m) => m.type() === 'error' && !/40[0149]/.test(m.text()) && problems.push('console: ' + m.text()))
const shot = (n) => page.screenshot({ path: `${out}/t4-${n}.png`, fullPage: true })
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false)
const expect = async (cond, what) => { if (!(await cond)) { problems.push('FAILED: ' + what); await shot('fail-' + what.replace(/\W+/g, '-')) } else console.log('ok -', what) }

await page.goto(base + '/')
await page.getByLabel('用户名').fill(user)
await page.getByLabel('密码').fill(password)
await page.getByRole('button', { name: '登录' }).click()
await page.waitForTimeout(800)

await page.goto(base + `/#/p/${pid}/setup`)
await expect(seen(page.getByText('建议补上')), 'C1: the check suggests adding a project description')
await expect(seen(page.getByRole('button', { name: '让 PM 起草一份' })), 'C1: "让 PM 起草一份" is offered')
await expect(seen(page.getByText(/pnpm/)), 'C3: the npm project is told pnpm saves disk')
await shot('1-missing')
await page.getByRole('button', { name: '让 PM 起草一份' }).click()
await expect(seen(page.getByText('等你批准'), 30000), 'C2: the check waits for approval')
await shot('2-waiting')
await page.goto(base + '/#/inbox')
await expect(seen(page.getByText(/direction\.md|项目说明/), 15000), 'C2: the inbox shows the PM-drafted proposal')
await shot('3-inbox')

await browser.close()
if (problems.length) { console.log(problems.join('\n')); process.exit(1) }
console.log('all good')
