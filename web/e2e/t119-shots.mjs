// T-119 self-check (mock data): knowledge overview at 375/1440 in light and dark, then approve and ignore.
import { chromium } from '@playwright/test'
const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
const problems = []
for (const theme of ['light', 'dark']) for (const width of [375, 1440]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: theme })
  await ctx.addInitScript((t) => localStorage.setItem('theme', t), theme)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => problems.push(e.message))
  await page.goto(`${base}/#/p/cadora/knowledge`)
  await page.getByText('待您批准').waitFor()
  await page.getByText('协作与流程规范').first().waitFor()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (overflow > 0) problems.push(`${theme}-${width}: horizontal overflow ${overflow}px`)
  await page.screenshot({ path: `${out}/overview-${theme}-${width}.png`, fullPage: true })
  if (theme === 'dark' && width === 1440) {
    // Expanding one card leaves the other collapsed; ignoring removes it and puts it on top of history.
    await page.getByRole('button', { name: '展开全文' }).first().click()
    console.log('expand: open', await page.getByRole('button', { name: '收起全文' }).count(), 'closed', await page.getByRole('button', { name: '展开全文' }).count())
    await page.screenshot({ path: `${out}/expanded-${theme}-${width}.png`, fullPage: true })
    const tab = page.getByRole('tab', { name: /待审提案/ })
    const before = await tab.innerText()
    await page.getByRole('button', { name: '忽略' }).nth(1).click()
    await page.getByText(/已忽略：群聊消息/).first().waitFor()
    console.log('ignore tab:', JSON.stringify(before), '→', JSON.stringify(await tab.innerText()), '| top:', JSON.stringify(await page.locator('section li').first().innerText()))
    await page.getByRole('button', { name: /查看关联任务/ }).first().click()
    await page.waitForURL(/\/task\//)
    console.log('关联任务 →', page.url())
    await page.goto(`${base}/#/p/cadora/knowledge`)
    await page.getByRole('button', { name: /UI 与设计规范/ }).click()
    console.log('group title → tab', await page.getByRole('tab', { selected: true }).innerText())
  }
  if (theme === 'light' && width === 1440) {
    await page.goto(`${base}/#/p/cc/knowledge`)
    await page.getByText('待您批准').waitFor()
    const tab = page.getByRole('tab', { name: /待审提案/ })
    const before = await tab.innerText()
    await page.getByRole('button', { name: '展开全文' }).first().click()
    await page.getByRole('button', { name: '收起全文' }).first().waitFor()
    await page.getByRole('button', { name: '写入仓库' }).first().click()
    await page.getByText('已批准：不要用系统弹窗').waitFor()
    const after = await tab.innerText()
    const first = await page.locator('section li').first().innerText()
    console.log('tab before/after:', JSON.stringify(before), JSON.stringify(after), '| top history row:', JSON.stringify(first))
    await page.screenshot({ path: `${out}/after-approve-${theme}-${width}.png`, fullPage: true })
    await page.getByRole('button', { name: /T-22/ }).first().click()
    await page.waitForURL(/\/task\/T-22/)
    console.log('history task link →', page.url())
  }
  await ctx.close()
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'no problems')
