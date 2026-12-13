// T-167 screens on mock data: built-in engine API settings and a quota-blocked task switching to the API.
// Usage: VITE_DATA=mock pnpm dev, then node e2e/t167.mjs <base> <out>
import { chromium } from '@playwright/test'
const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
const problems = []
for (const width of [375, 768]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  await page.goto(base + '/#/settings')
  await page.getByText('内置引擎').waitFor()
  await page.screenshot({ path: `${out}/t167-settings-${width}.png`, fullPage: true })
  await page.getByRole('button', { name: /Claude Code/ }).first().click()
  await page.getByRole('radio', { name: '模型 API' }).click()
  await page.getByText('API 模式需要 API key').waitFor()
  await page.screenshot({ path: `${out}/t167-api-sheet-missing-${width}.png` })
  await page.getByLabel('API key').fill('sk-demo')
  await page.getByRole('button', { name: '保存' }).click()
  await page.getByText('当前：API').first().waitFor()
  await page.screenshot({ path: `${out}/t167-settings-api-${width}.png`, fullPage: true })
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (scroll > 0) problems.push(`settings ${width}: horizontal overflow ${scroll}px`)
  await page.goto(base + '/#/p/cc/task/T-18')
  await page.getByRole('button', { name: '改用 API 继续' }).waitFor()
  await page.screenshot({ path: `${out}/t167-task-quota-${width}.png`, fullPage: true })
  if (width === 768) {
    await page.getByRole('button', { name: '改用 API 继续' }).click()
    await page.getByText('改用 API 继续，已重新排队').waitFor()
    await page.screenshot({ path: `${out}/t167-task-switched-${width}.png` })
  }
  await ctx.close()
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'no problems')
