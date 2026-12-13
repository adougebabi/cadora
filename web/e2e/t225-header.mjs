import { chromium, expect } from '@playwright/test'
const [base, out] = process.argv.slice(2)
const browser = await chromium.launch()
const problems = []
for (const [tid, label] of [['T-193', 'done'], ['T-48', 'running'], ['T-119', 'ready']]) for (const width of [375, 390, 768, 1280, 1440]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  page.on('pageerror', (e) => problems.push(e.message))
  await page.goto(`${base}/#/p/cadora/task/${tid}`)
  await page.locator('h1').first().waitFor()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('h1 + div').getByText('Codex Bot', { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const ops = await page.getByRole('group', { name: '任务操作' }).locator('button:visible').allInnerTexts()
  const crumbs = await page.getByRole('navigation', { name: '任务导航' }).locator('a:visible').allInnerTexts()
  const body = await page.locator('body').innerText()
  const bad = ['← 任务列表', '⋯', '自动分配（bot 池）', 'git branch'].filter((s) => body.includes(s))
  const row = await page.locator('h1').first().evaluate((h) => { const r = h.nextElementSibling; return r.getBoundingClientRect().height })
  if (width > 768) {
    expect(crumbs).toEqual(['cadora', '任务看板', tid])
    const links = page.getByRole('navigation', { name: '任务导航' }).locator('a')
    for (const [i, suffix] of ['group', 'group?tab=board', 'task/' + tid].entries()) {
      expect(new URL(await links.nth(i).getAttribute('href'), page.url()).hash).toBe('#/p/cadora/' + suffix)
    }
    expect(bad).toEqual([])
    expect(row).toBeLessThanOrEqual(26)
    expect(ops.includes('暂停运行')).toBe(label === 'running')
    if (label === 'done') expect(ops).toEqual(['重新打开', '查看 Trace 日志'])
    await expect(page.getByRole('button', { name: '编辑标签' })).toBeVisible()
  }
  console.log(width, label, 'crumbs', JSON.stringify(crumbs), 'ops', JSON.stringify(ops), 'bad', JSON.stringify(bad), 'pillRowH', row)
  await page.screenshot({ path: `${out}/${label}-${width}.png` })
  if (width <= 768) {
    expect(crumbs).toEqual([tid + ' · 任务详情'])
    expect(ops).toEqual(label === 'done' ? ['重新打开', '查看 Trace 日志'] : ['重新指派', '查看 Trace 日志', '更多'])
    expect(row).toBeLessThanOrEqual(26)
    await expect(page.locator('h1 + div > :visible')).toHaveCount(3) // 状态、优先级与难度组合、执行 bot
    await expect(page.getByRole('button', { name: '编辑标签' })).toBeVisible()
    const bar = page.getByRole('group', { name: '任务操作' })
    await expect(bar).toHaveCSS('position', 'fixed')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(() => bar.evaluate(el => {
      const content = el.closest('header').nextElementSibling
      return content.getBoundingClientRect().bottom <= el.getBoundingClientRect().top + 1
    })).toBe(true)
    await page.screenshot({ path: `${out}/${label}-end-${width}.png` })
    if (label !== 'done') {
      await bar.getByRole('button', { name: '更多' }).click()
      const drawer = page.getByRole('dialog', { name: '更多操作' })
      await expect(drawer).toBeVisible()
      await expect(drawer.getByText('暂停运行')).toHaveCount(label === 'running' ? 1 : 0)
    }
  }
  await page.close()
}
// reopen works in mock
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
await page.goto(`${base}/#/p/cadora/task/T-193`)
await page.getByRole('button', { name: '重新打开' }).click()
await expect(page.getByRole('button', { name: '重新指派' })).toBeVisible()
await expect(page.getByRole('button', { name: '重新打开' })).toHaveCount(0)
await expect(page.getByRole('button', { name: '暂停运行' })).toHaveCount(0)
console.log('after reopen ops', JSON.stringify(await page.getByRole('group', { name: '任务操作' }).locator('button:visible').allInnerTexts()))
expect(problems).toEqual([])
await browser.close()
