// End-to-end check against a running control plane loaded with the demo seed.
// Usage: node e2e/real.mjs <baseURL> <outDir> <user> <password>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, user, password] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
const problems = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
page.on('console', (m) => m.type() === 'error' && !m.text().includes('401') && problems.push('console: ' + m.text()))
const shot = (n) => page.screenshot({ path: `${out}/real-${n}.png` })
const expect = async (cond, what) => { if (!(await cond)) { problems.push('FAILED: ' + what); await shot('fail-' + what.replace(/\W+/g, '-')) } }

await page.goto(base + '/')
await page.getByLabel('用户名').fill(user)
await page.getByLabel('密码').fill('wrong password!!')
await page.getByRole('button', { name: '登录' }).click()
await expect(page.getByText('用户名或密码不对').waitFor({ timeout: 5000 }).then(() => true, () => false), 'wrong password message')
await page.getByLabel('密码').fill(password)
await page.getByRole('button', { name: '登录' }).click()
await expect(page.getByText('companion-chat · 项目组').waitFor({ timeout: 5000 }).then(() => true, () => false), 'home list after login')
await shot('1-home')

await page.goto(base + '/#/inbox')
await page.getByText('T-21 签到页头像不显示').waitFor()
const mergeCard = page.locator('article', { hasText: 'T-21 签到页头像不显示' })
await mergeCard.getByRole('button', { name: '合并' }).click()
await expect(mergeCard.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'merged item leaves inbox')
await shot('2-inbox-after-merge')

await page.goto(base + '/#/p/cc/group')
await expect(page.getByText('T-21 进入合并队列').waitFor({ timeout: 5000 }).then(() => true, () => false), 'merge event in group chat')
await shot('3-group')

// A second tab changes data; SSE should refresh this page without reload.
const other = await ctx.newPage()
await other.goto(base + '/#/p/cc/pm')
await other.getByRole('textbox').fill('设置页的通知开关点了没反应')
await other.getByRole('button', { name: '发送' }).click()
await page.goto(base + '/#/p/cc/pm')
await expect(page.getByText('设置页的通知开关点了没反应').first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'message from other tab shows up')
await expect(page.getByText(/建了 T-\d+/).first().waitFor({ timeout: 8000 }).then(() => true, () => false), 'PM replies with the task it created')
await page.goto(base + '/#/p/cc/group')
await expect(page.getByText(/T-\d+ 交给你/).last().waitFor({ timeout: 5000 }).then(() => true, () => false), 'PM hands the task out in the group')
await shot('3b-pm-dispatch')
await other.close()

await page.goto(base + '/#/proto/P-9?task=T-22')
const frame = page.frameLocator('iframe')
await expect(frame.getByText('收藏夹').first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'prototype renders in sandbox')
await shot('4-proto')

await page.goto(base + '/#/p/cc/group')
await page.getByRole('button', { name: '成员' }).click()
await page.getByRole('dialog').getByRole('button', { name: /小克/ }).click()
await page.getByRole('button', { name: '改名字' }).click()
await page.locator('#bot-name').fill('克克')
await page.keyboard.press('Enter')
await page.waitForTimeout(500)
await page.reload()
await page.getByRole('button', { name: '成员' }).click()
await expect(page.getByRole('dialog').getByText('克克').waitFor({ timeout: 5000 }).then(() => true, () => false), 'rename persists after reload')
await shot('5-renamed')

await browser.close()
console.log(problems.length ? problems.join('\n') : 'all checks passed')
