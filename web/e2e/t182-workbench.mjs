// VITE_DATA=mock vite build && node e2e/t182-workbench.mjs dist ../artifacts/T-182
import { chromium, expect } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const [build = 'dist', out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const page = await browser.newPage({ viewport: { width, height: width === 768 ? 1024 : 812 }, serviceWorkers: 'block', hasTouch: true })
    page.setDefaultTimeout(30000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path) })
    })
    const tabBar = page.getByRole('navigation', { name: '主导航' })
    const rows = page.getByTestId('workbench-row')
    const ensure44 = async locator => {
      for (const box of await locator.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON())))
        expect(Math.min(box.width, box.height), JSON.stringify(box)).toBeGreaterThanOrEqual(44)
    }

    // Real pending count, read from the inbox page itself.
    await page.goto(origin + '/#/inbox')
    await expect(page.locator('main h1')).toHaveText('收件箱')
    await expect(page.getByRole('heading', { name: '收件箱 bot' })).toBeVisible()
    await expect(page.locator('main [data-slot=skeleton]')).toHaveCount(0)
    const pendingList = page.locator('section').filter({ has: page.getByRole('heading', { name: '待处理', exact: true }) }).locator('ul').first()
    const pending = await pendingList.count() ? await pendingList.locator(':scope > li').count() : 0

    await page.goto(origin + '/#/')
    await expect(rows.first()).toBeVisible()

    // C1 floating capsule with exactly three tabs, 12–16px above the bottom edge.
    await expect(tabBar.getByRole('link')).toHaveText([/^工作台$/, /^(\d+\+?)?收件箱$/, /^设置$/])
    await expect(tabBar.getByRole('link', { name: '工作台' })).toHaveAttribute('aria-current', 'page')
    const bar = await tabBar.boundingBox()
    const gap = (width === 768 ? 1024 : 812) - (bar.y + bar.height)
    expect(gap).toBeGreaterThanOrEqual(12)
    expect(gap).toBeLessThanOrEqual(16)
    expect(Math.abs(bar.x + bar.width / 2 - width / 2)).toBeLessThanOrEqual(1)
    const style = await tabBar.evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, blur: s.backdropFilter, radius: s.borderTopLeftRadius } })
    expect(style.bg).toBe('rgba(255, 255, 255, 0.9)')
    expect(style.blur).toContain('blur')
    const active = await tabBar.locator('[aria-current=page]').evaluate(el => getComputedStyle(el).color)
    expect(active).toBe('rgb(79, 70, 229)')

    // C2 badge shows the real number of pending items.
    const badge = tabBar.locator('.tab-bar-badge')
    if (pending > 0) await expect(badge).toHaveText(pending > 99 ? '99+' : String(pending))
    else await expect(badge).toHaveCount(0)

    // C3 top bar: brand plus two round buttons, no search box, no subtitle.
    const header = page.locator('main header')
    await expect(header).toContainText('Cadora')
    await expect(header.getByRole('button')).toHaveCount(1)
    await expect(header.getByRole('link')).toHaveCount(1)
    await expect(header.getByRole('button', { name: '搜索' })).toBeVisible()
    await expect(header.getByRole('link', { name: '新建项目' })).toBeVisible()
    await expect(header.locator('input, p, small')).toHaveCount(0)
    for (const button of await header.locator('button, a').all()) {
      const box = await button.boundingBox()
      expect(Math.round(box.width)).toBe(Math.round(box.height))
      expect(box.width).toBeGreaterThanOrEqual(44)
    }

    // C4 every expanded project has exactly PM and "name · 项目组", each with time + summary from data.
    const sections = page.locator('main section')
    const count = await sections.count()
    expect(count).toBeGreaterThan(0)
    for (let i = 0; i < count; i++) {
      const section = sections.nth(i)
      const name = await section.getAttribute('aria-label')
      const items = section.getByTestId('workbench-row')
      await expect(items).toHaveCount(2)
      await expect(items.nth(0).locator('.text-\\[15px\\]')).toHaveText('PM')
      await expect(items.nth(1).locator('.text-\\[15px\\]')).toHaveText(name + ' · 项目组')
      for (const item of await items.all()) {
        await expect(item.locator('time')).toHaveCount(1)
        await expect(item.locator('.text-\\[13px\\]')).not.toBeEmpty()
      }
    }
    // Collapse and expand.
    await sections.first().getByRole('button').click()
    await expect(sections.first().getByTestId('workbench-row')).toHaveCount(0)
    await sections.first().getByRole('button').click()
    await expect(sections.first().getByTestId('workbench-row')).toHaveCount(2)

    // C6 no horizontal scroll, 44px targets.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await ensure44(tabBar.getByRole('link'))
    await ensure44(rows)
    await ensure44(sections.getByRole('button'))

    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    if (out) await page.screenshot({ path: join(out, `workbench-${width}.png`) })

    // C5 the last row clears the capsule when scrolled to the bottom (pad the list so it overflows).
    await page.evaluate(() => {
      const list = document.querySelector('.workbench > div:last-child')
      const filler = document.createElement('div')
      filler.style.height = '1200px'
      filler.dataset.filler = ''
      list.prepend(filler)
    })
    await page.locator('main').evaluate(el => el.scrollTo(0, el.scrollHeight))
    await page.waitForTimeout(200)
    const last = await rows.last().boundingBox()
    const barTop = (await tabBar.boundingBox()).y
    expect(last.y + last.height).toBeLessThanOrEqual(barTop)
    if (out) await page.screenshot({ path: join(out, `workbench-${width}-bottom.png`) })

    // Search opens in a sheet (Cadora Iris F 17/F 29) and filters.
    await page.reload()
    await page.getByRole('button', { name: '搜索' }).click()
    await expect(page.getByRole('searchbox', { name: '搜索项目或消息' })).toBeFocused()
    await page.keyboard.type('zzzz-不存在')
    await expect(page.getByText('没有匹配的项目或消息')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(rows.first()).toBeVisible()

    // Tabs navigate; project pages do not show the capsule.
    await tabBar.getByRole('link', { name: /^收件箱/ }).click()
    await expect(page).toHaveURL(/#\/inbox$/)
    await expect(tabBar.getByRole('link', { name: /^收件箱/ })).toHaveAttribute('aria-current', 'page')
    if (out) await page.screenshot({ path: join(out, `inbox-${width}.png`) })
    await tabBar.getByRole('link', { name: '设置' }).click()
    await expect(page).toHaveURL(/#\/settings$/)
    await tabBar.getByRole('link', { name: '工作台' }).click()
    await rows.nth(1).click()
    await expect(page).toHaveURL(/#\/p\/[^/]+\/group$/)
    await expect(tabBar).toHaveCount(0)

    expect(errors).toEqual([])
    await page.close()
    console.log(`ok ${width}: ${count} projects, inbox pending ${pending}, tab bar gap ${gap}px`)
  }
} finally {
  await browser.close()
}
