// VITE_DATA=mock vite build && node e2e/t126-navigation.mjs dist <screenshots>
import { chromium, expect } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const [build = 'dist', out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
for (const width of [1280, 375, 768]) {
  for (const colorScheme of ['light', 'dark']) {
    const browser = await chromium.launch({
      args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : [],
    })
    try {
      const page = await browser.newPage({ colorScheme, viewport: { width, height: width === 768 ? 1024 : 860 }, serviceWorkers: 'block' })
      page.setDefaultTimeout(30000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route(origin + '/**', route => {
        const path = new URL(route.request().url()).pathname
        return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path) })
      })
      const sidebar = page.locator('.rail-sidebar')
      const menu = page.getByRole('button', { name: '项目导航', exact: true })
      const rail = page.locator('.rail-compact')
      async function capture(state) {
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(350)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        if (await sidebar.isVisible()) expect(await sidebar.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
        if (out) await page.screenshot({ path: join(out, width + '-' + colorScheme + '-' + state + '.png') })
      }
      await page.goto(origin + '/#/p/cadora/group?tab=board')
      await expect(page.getByTestId('lane-count-doing')).toHaveText('1')
      if (width <= 768) {
        // T-128 C7/C8, U-39, C-03
        await expect(rail).toHaveCount(0)
        await expect(menu).toBeInViewport()
        const box = await menu.boundingBox()
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
        expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
        await capture('board')
        await menu.click()
      }
      await expect(sidebar.locator('.rail-count')).toHaveText('1 运行中 · 2 排队')
      await expect(sidebar.locator('.rail-next')).toHaveText('下一个：T-108 空间资源自动清理')
      await expect(sidebar).not.toContainText(/队列第|等待槽位/)
      await expect(sidebar.locator('.rail-nav-row')).toHaveCount(2)
      await expect(sidebar.locator('.rail-team')).toHaveAttribute('data-selected', 'true')
      await capture('navigation')
      if (width <= 768) {
        await page.mouse.click(width - 8, 300)
        await expect(sidebar).toBeHidden()
        await menu.click()
      }
      await sidebar.locator('[data-key="2"]').click()
      await expect(page).toHaveURL(/\/pm$/)
      if (width <= 768) {
        await expect(sidebar).toBeHidden()
        await expect(page.locator('main h1')).toContainText('PM')
        await menu.click()
      }
      await sidebar.locator('.rail-team').click()
      await expect(page).toHaveURL(/group\?tab=board/)
      const knowledge = page.getByRole('tab', { name: '项目知识' })
      await expect(knowledge).toBeVisible()
      await expect(knowledge.locator('..').getByRole('tab')).toHaveText(['群聊', /任务看板/, '项目知识'])
      await knowledge.click()
      await expect(page).toHaveURL(/\/knowledge$/)
      await expect(knowledge).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('新增规则', { exact: true })).toBeVisible()
      await page.mouse.move(width - 10, 10)
      await capture('knowledge')
      await page.getByRole('tab', { name: '群聊', exact: true }).click()
      await expect(page).toHaveURL(/\/group$/)
      await page.getByRole('tab', { name: /任务看板/ }).click()
      await expect(page.getByTestId('lane-count-doing')).toHaveText('1')
      if (width === 1280) {
        await page.getByLabel('收起项目导航').click()
        await expect(rail.locator('.rail-next')).toHaveCount(0)
        await expect(rail).toHaveCSS('width', '56px')
        await page.reload()
        await expect(rail.locator('.rail-running')).toBeVisible()
        await expect(rail.locator('.rail-pending')).toHaveText(/^\d+$/)
        await page.mouse.move(600, 1)
        // C1, C3, C4 — check geometry, shortcuts and a single active destination.
        expect((await page.locator('main').boundingBox()).x).toBeGreaterThanOrEqual(56)
        await capture('icons')
        for (const icon of await rail.locator('[data-key]').all()) {
          await expect(icon).toHaveAttribute('aria-label', /.+ ⌥(?:[1-9]|\[)$/)
        }
        await rail.getByLabel('搜索 ⌘K').hover()
        await expect(page.getByRole('tooltip')).toContainText('搜索 ⌘K')
        for (const [key, url] of [[1, '/inbox'], [2, '/pm'], [3, '/group'], [4, '/group?tab=board'], [5, '/knowledge'], [6, '/group?tab=board']]) {
          await rail.locator('[data-key="' + key + '"]').click()
          await expect.poll(() => page.url().endsWith(url)).toBe(true)
          const active = rail.locator('[data-key="' + (key === 6 ? 4 : key) + '"]')
          await expect.poll(() => active.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
        }
        await page.mouse.move(600, 1)
        await expect(rail.locator('.rail-team')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        // On global pages reloading must not silently change the target of the PM shortcut.
        await page.goto(origin + '/#/p/cc/pm')
        await expect(rail.locator('[data-key="2"]')).toHaveAttribute('href', /\/cc\/pm$/)
        await rail.locator('.rail-inbox').click()
        await expect(page).toHaveURL(/\/inbox$/)
        await page.reload()
        await expect(rail.locator('[data-key="2"]')).toHaveAttribute('href', /\/cc\/pm$/)
        await page.keyboard.press('Control+k')
        await expect(page.locator('#project-search')).toBeFocused()
        await page.reload()
        await expect(sidebar.locator('#project-search')).toBeVisible()
      }
      expect(errors).toEqual([])
      console.log(width, colorScheme, 'OK')
    } finally {
      await browser.close()
    }
  }
}
