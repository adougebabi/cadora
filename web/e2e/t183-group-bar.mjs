// VITE_DATA=mock vite build && node e2e/t183-group-bar.mjs dist ../artifacts/T-183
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
    await page.goto(origin + '/#/')
    await page.evaluate(() => localStorage.clear())
    await page.goto(origin + '/#/p/cc/group')
    const bar = page.getByTestId('group-bar')
    const switcher = bar.getByTestId('group-view-switcher')
    await expect(switcher).toBeVisible()
    await expect(page.locator('main [data-slot=skeleton]')).toHaveCount(0)

    // C1 one 48px row: round back button, "项目名 · 视图 ▾", at most two icon buttons on the right.
    expect((await bar.boundingBox()).height).toBe(48)
    const back = bar.getByRole('link', { name: '返回工作台' })
    const backBox = await back.boundingBox()
    expect(backBox.width).toBe(backBox.height)
    expect(backBox.width).toBeGreaterThanOrEqual(44)
    expect(parseFloat(await back.evaluate(el => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(backBox.width / 2)
    await expect(switcher).toHaveText(/·\s*群聊$/)
    const sw = await switcher.boundingBox()
    expect(Math.abs(sw.x + sw.width / 2 - width / 2)).toBeLessThanOrEqual(width === 768 ? 40 : 60)
    const right = bar.locator(':scope > div').last().getByRole('button')
    expect(await right.count()).toBeLessThanOrEqual(2)

    // C3 no "N 个智能体在线" style subtitle anywhere on the page.
    await expect(page.getByText(/智能体在线|多 Agent 协同群/)).toHaveCount(0)
    await expect(page.locator('main h1')).toHaveCount(0)

    // C4 dispatch filters stay visible while the search field toggles.
    const filterBar = page.getByRole('group', { name: '筛选群聊' })
    await expect(filterBar).toBeVisible()
    await expect(page.getByLabel('搜索消息')).toHaveCount(0)
    if (out) await page.screenshot({ path: `${out}/group-chat-${width}.png` })
    await bar.getByRole('button', { name: '筛选' }).click()
    await expect(filterBar).toBeVisible()
    await expect(filterBar.getByRole('button', { name: '全部消息' })).toHaveAttribute('aria-pressed', 'true')
    if (out) await page.screenshot({ path: `${out}/group-filter-${width}.png` })
    await bar.getByRole('button', { name: '筛选' }).click()
    await expect(filterBar).toBeVisible()
    await expect(page.getByLabel('搜索消息')).toHaveCount(0)

    // C5 user scrolling down the long chat folds the bar into a top-left capsule; scrolling back restores it.
    const scroller = page.locator('#group-chat-scroll')
    await scroller.evaluate(el => { el.scrollTop = 0 })
    await page.waitForTimeout(200)
    await expect(page.getByTestId('group-bar-capsule')).toHaveCount(0) // programmatic scroll leaves the bar alone
    const sb = await scroller.boundingBox()
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 200); await page.waitForTimeout(60) }
    const capsule = page.getByTestId('group-bar-capsule')
    await expect(capsule).toBeVisible()
    await expect(page.locator('[data-testid=group-bar]').locator('..')).toHaveCSS('height', '0px')
    const cb = await capsule.boundingBox()
    expect(cb.x).toBeLessThanOrEqual(12)
    expect(cb.y).toBeLessThanOrEqual(12)
    await expect(capsule.getByTestId('group-view-switcher')).toHaveText(/·\s*群聊$/)
    await page.waitForTimeout(400)
    if (out) await page.screenshot({ path: `${out}/group-collapsed-${width}.png` })
    await page.waitForTimeout(400)
    for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -150); await page.waitForTimeout(60) }
    await expect(capsule).toHaveCount(0)
    await expect(page.locator('[data-testid=group-bar]').locator('..')).toHaveCSS('height', '48px')

    // C2 + 5 the dropdown switches the three views, marks the current one, and is remembered.
    await switcher.click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitemradio')).toHaveText(['群聊', /^任务看板/, '项目知识'])
    await expect(menu.getByRole('menuitemradio', { name: '群聊' })).toHaveAttribute('aria-checked', 'true')
    if (out) await page.screenshot({ path: `${out}/group-switcher-${width}.png` })
    await menu.getByRole('menuitemradio', { name: /任务看板/ }).click()
    await expect(switcher).toHaveText(/·\s*任务看板$/)
    await expect(page).toHaveURL(/tab=board/)
    await expect(bar.getByRole('button', { name: '筛选' })).toHaveCount(0)
    await switcher.click()
    await expect(menu.getByRole('menuitemradio', { name: /任务看板/ })).toHaveAttribute('aria-checked', 'true')
    await menu.getByRole('menuitemradio', { name: '项目知识' }).click()
    await expect(page).toHaveURL(/\/p\/cc\/knowledge/)
    await expect(switcher).toHaveText(/·\s*项目知识$/)
    // Back to the workbench; the project row reopens the last view.
    await bar.getByRole('link', { name: '返回工作台' }).click()
    await page.locator('[data-testid=workbench-row][href*="/p/cc/"]').filter({ hasText: '· 项目组' }).click()
    await expect(page).toHaveURL(/\/p\/cc\/knowledge/)
    await switcher.click()
    await menu.getByRole('menuitemradio', { name: '群聊' }).click()
    await expect(page).toHaveURL(/\/p\/cc\/group$/)
    await expect(switcher).toHaveText(/·\s*群聊$/)

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    expect(errors).toEqual([])
    console.log(`ok ${width}: bar 48px, right buttons ${await right.count()}, filter folded, capsule at (${Math.round(cb.x)},${Math.round(cb.y)}), view remembered`)
    await page.close()
  }
} finally {
  await browser.close()
}
