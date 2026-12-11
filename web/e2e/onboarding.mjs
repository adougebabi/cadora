// Onboarding against a running control plane with one space joined (and running) and no projects:
// new project → access checks → custom engine → bot on it → delete the space.
// Usage: node e2e/onboarding.mjs <baseURL> <outDir> <user> <password> <repo URL>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, user, password, repo] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
const problems = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
page.on('console', (m) => m.type() === 'error' && !m.text().includes('401') && problems.push('console: ' + m.text()))
const shot = (n) => page.screenshot({ path: `${out}/onboarding-${n}.png`, fullPage: true })
const step = async (what, fn) => {
  try {
    await fn()
  } catch (e) {
    problems.push(`FAILED: ${what}: ${e.message.split('\n')[0]}`)
    await shot('fail-' + what.replace(/\W+/g, '-'))
  }
}

await page.goto(base + '/')
await page.getByLabel('用户名').fill(user)
await page.getByLabel('密码').fill(password)
await page.getByRole('button', { name: '登录' }).click()

let pid = ''
await step('new project from the empty home', async () => {
  await page.getByRole('link', { name: '新建项目' }).last().click()
  await page.getByLabel('仓库地址').fill(repo)
  await page.getByLabel('名称').fill('演示项目')
  await page.getByRole('button', { name: 'laptop' }).waitFor()
  await shot('1-new')
  await page.getByRole('button', { name: '建好，去检查' }).click()
  await page.getByText('读取仓库').waitFor()
  pid = page.url().match(/#\/p\/([^/]+)\/setup/)[1]
})
await step('access checks pass', async () => {
  await page.getByText('推送权限').waitFor()
  await page.locator('li li', { hasText: '推送权限' }).locator('svg.text-emerald-600').waitFor({ timeout: 60000 })
  await page.getByText('都准备好了').waitFor()
  await shot('2-setup')
})
await step('custom engine', async () => {
  await page.goto(base + '/#/settings')
  await page.getByRole('button', { name: '添加引擎' }).click()
  await page.getByLabel('引擎名').fill('fakecli')
  await page.getByLabel('命令', { exact: true }).fill('fakecli --brief {prompt_file}')
  await shot('3-engine')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('laptop 上可用').waitFor({ timeout: 70000 })
  await shot('4-engines')
})
await step('bot on the custom engine', async () => {
  await page.goto(base + `/#/p/${pid}/setup`)
  await page.getByRole('button', { name: '添加 bot' }).click()
  await page.getByRole('button', { name: /^fakecli/ }).click()
  await page.getByLabel('名字').fill('Gemini-1')
  await shot('5-add-bot')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await page.locator('main li', { hasText: 'Gemini-1' }).waitFor()
  await shot('6-setup-with-bot')
})
await step('delete the space', async () => {
  await page.goto(base + '/#/spaces')
  await page.getByRole('button', { name: '删除空间' }).click()
  await shot('7-delete')
  await page.getByRole('button', { name: '确认删除' }).click()
  await page.getByText('还没有空间').waitFor()
})

await browser.close()
if (problems.length) {
  console.log(problems.join('\n'))
  process.exit(1)
}
console.log('onboarding ok')
