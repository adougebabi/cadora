import { chromium } from '@playwright/test'
const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
const problems = []
for (const [tid, label] of [['T-193', 'done'], ['T-48', 'running']]) for (const width of [1280, 1440]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  page.on('pageerror', (e) => problems.push(e.message))
  await page.goto(`${base}/#/p/cadora/task/${tid}`)
  await page.locator('h1').first().waitFor()
  await page.waitForTimeout(800)
  const ops = await page.getByRole('group', { name: '任务操作' }).locator('button:visible').allInnerTexts()
  const crumbs = await page.getByRole('navigation', { name: '任务导航' }).locator('a:visible').allInnerTexts()
  const body = await page.locator('main, body').first().innerText()
  const bad = ['← 任务列表', '⋯', '自动分配（bot 池）', 'git branch'].filter((s) => body.includes(s))
  const row = await page.locator('h1').first().evaluate((h) => { const r = h.nextElementSibling; return r.getBoundingClientRect().height })
  console.log(width, label, 'crumbs', JSON.stringify(crumbs), 'ops', JSON.stringify(ops), 'bad', JSON.stringify(bad), 'pillRowH', row)
  await page.screenshot({ path: `${out}/${label}-${width}.png` })
  await page.close()
}
// reopen works in mock
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
await page.goto(`${base}/#/p/cadora/task/T-193`)
await page.getByRole('button', { name: '重新打开' }).click()
await page.waitForTimeout(800)
console.log('after reopen ops', JSON.stringify(await page.getByRole('group', { name: '任务操作' }).locator('button:visible').allInnerTexts()))
console.log('problems', problems)
await browser.close()
