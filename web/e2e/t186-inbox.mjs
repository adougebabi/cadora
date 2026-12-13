// VITE_DATA=mock npx vite build && node e2e/t186-inbox.mjs dist ../artifacts/T-186
import { chromium, expect } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const [build = 'dist', out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const height = width === 768 ? 1024 : 812
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block', hasTouch: true })
    page.setDefaultTimeout(30000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path) })
    })
    await page.goto(origin + '/#/inbox')
    await expect(page.locator('main [data-slot=skeleton]')).toHaveCount(0)
    const pendingSection = page.locator('section').filter({ has: page.getByRole('heading', { name: '待处理', exact: true }) })
    const pendingCards = pendingSection.locator('ul > li')
    const handled = page.getByTestId('inbox-handled')
    await expect(pendingCards.first()).toBeVisible()

    // C1 title + pending count, refresh and filter icons, no subtitle line.
    const header = page.locator('main header')
    await expect(header.locator('h1')).toHaveText('收件箱')
    await expect(header.locator('h1 + div')).toHaveCount(0)
    await expect(header).not.toContainText('所有项目等你处理的事')
    const count = await pendingCards.count()
    expect(count).toBeGreaterThan(0)
    await expect(header).toContainText(`${count} 项待处理`)
    await expect(header.getByRole('button', { name: '刷新' })).toBeVisible()
    await expect(header.getByRole('button', { name: '筛选' })).toBeVisible()
    await header.getByRole('button', { name: '刷新' }).click()
    await expect(header.getByRole('button', { name: '刷新' })).toBeEnabled()

    // Pending is newest first.
    const times = await pendingSection.locator('ul > li time').evaluateAll(els => els.map(el => Date.parse(el.getAttribute('datetime'))))
    expect(times).toEqual([...times].sort((a, b) => b - a))

    // C3 every pending card names its project or bot, and a relative time.
    for (const card of await pendingCards.all()) {
      await expect(card.getByTestId('inbox-source')).not.toBeEmpty()
      await expect(card.locator('time')).toHaveText(/前|刚刚/)
    }

    // C4 proposals keep 忽略 / 写入仓库 in place.
    const proposal = pendingCards.filter({ hasText: '知识提案' }).first()
    await expect(proposal.getByRole('button', { name: '忽略' })).toBeVisible()
    await expect(proposal.getByRole('button', { name: '写入仓库' })).toBeVisible()
    await expect(proposal.getByTestId('inbox-source')).toContainText('PM')

    // Bottom capsule keeps 收件箱 selected (mobile only; 768 uses the sidebar).
    const tabBar = page.getByRole('navigation', { name: '主导航' })
    if (await tabBar.count()) await expect(tabBar.getByRole('link', { name: /^(\d+\+?)?收件箱/ })).toHaveAttribute('aria-current', 'page')

    // C2 act on two items: they leave 待处理 and sink into 已处理 at the bottom.
    await expect(handled).toHaveCount(0)
    await proposal.getByRole('button', { name: '写入仓库' }).click()
    await expect(handled).toContainText('已写入')
    const merge = pendingCards.filter({ hasText: 'T-21' }).first()
    await merge.getByRole('button', { name: '合并' }).click()
    await expect(handled).toContainText('已合并')
    await expect(pendingSection).not.toContainText('不要用系统弹窗')
    await expect(pendingSection).not.toContainText('T-21')
    await expect(handled.locator('li')).toHaveCount(2)
    const below = await page.evaluate(() => {
      const h = document.querySelector('[data-testid=inbox-handled]')
      return [...document.querySelectorAll('main section ul > li')].filter(li => !h.contains(li)).every(li => li.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    expect(below).toBe(true)
    // History is kept locally (the server drops handled items), and can be folded.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cadora.inbox.handled')).length)).toBe(2)
    await handled.getByRole('button', { name: /已处理/ }).click()
    await expect(handled.locator('li')).toHaveCount(0)
    await handled.getByRole('button', { name: /已处理/ }).click()

    // Filter narrows every group to one kind.
    await header.getByRole('button', { name: '筛选' }).click()
    await page.getByRole('menuitemradio', { name: '待决策' }).click()
    await expect(header.getByRole('button', { name: '筛选：待决策' })).toBeVisible()
    for (const card of await pendingCards.all()) await expect(card).toContainText('待决策')
    await expect(handled).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await header.getByRole('button', { name: /筛选/ }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.getByRole('menuitemradio', { name: '全部' }).click()
    await expect(handled.locator('li')).toHaveCount(2)

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    if (out) {
      await page.screenshot({ path: join(out, `inbox-${width}.png`) })
      // The last pending card and the 已处理 group in one frame.
      await handled.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await page.waitForTimeout(200)
      await page.screenshot({ path: join(out, `inbox-${width}-handled.png`) })
    }
    expect(errors).toEqual([])
    await page.close()
    console.log(`ok ${width}: ${count} pending, 2 handled below them`)
  }
} finally {
  await browser.close()
}
