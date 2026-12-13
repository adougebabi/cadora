// T-190 self-check: PC PM 直连 page bar, centred feed, Indigo user bubble and the one-line thinking state.
// VITE_DATA=mock vite build && node e2e/t190-pm-direct.mjs dist ../artifacts/T-190
import { chromium, expect } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const [build = 'dist', out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
const browser = await chromium.launch()
try {
  for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' })
    page.setDefaultTimeout(30000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path) })
    })
    await page.goto(origin + '/#/')
    await page.evaluate(() => localStorage.clear())
    await page.goto(origin + '/#/p/cc/pm')
    await page.locator('[role=log]').waitFor()

    // C1 / C2: one row ≤ 48px, "项目 / PM 直连" + today's cost + online, nothing on the right, no subtitle.
    const bar = page.getByTestId('pm-bar')
    await expect(bar.getByRole('heading')).toContainText('PM 直连')
    await expect(bar.getByTestId('pm-bar-status')).toContainText('今日')
    await expect(bar.getByTestId('pm-bar-status')).toContainText(/在线|离线/)
    const barBox = await bar.boundingBox()
    if (barBox.height > 48) throw new Error(`${width}: bar is ${barBox.height}px`)
    for (const label of ['任务看板', '项目知识']) await expect(bar.getByText(label)).toHaveCount(0)
    await expect(page.locator('main header').getByRole('link')).toHaveCount(0)
    const statusBox = await bar.getByTestId('pm-bar-status').boundingBox()
    const headBox = await bar.getByRole('heading').boundingBox()
    if (Math.abs(statusBox.y + statusBox.height / 2 - (headBox.y + headBox.height / 2)) > 2) throw new Error(`${width}: status not on the title row`)
    if (width >= 768 && statusBox.x + statusBox.width > barBox.x + barBox.width / 2 + 120) throw new Error(`${width}: status is not top left`)

    // C3: the feed is centred, ≤ 860px.
    const log = await page.locator('[role=log]').boundingBox()
    if (log.width > 860) throw new Error(`${width}: feed ${log.width}px wide`)
    const main = await page.locator('[role=log]').evaluate(el => el.parentElement.parentElement.getBoundingClientRect().toJSON())
    if (Math.abs(log.x - main.x - (main.x + main.width - log.x - log.width)) > 2) throw new Error(`${width}: feed not centred`)

    await page.getByRole('textbox').fill('签到页的头像在手机上不显示')
    await page.getByRole('button', { name: '发送' }).click()

    // C4: a borderless one-line status under the newest message, folded until clicked.
    const line = page.getByTestId('thinking-line').last()
    await line.waitFor()
    const toggle = line.getByTestId('thinking-toggle')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toContainText('正在思考')
    const style = await line.evaluate(el => {
      // Boxes, not icons: anything bordered at least 28px tall that is visible (the folded step list is inert).
      const all = [el, ...el.querySelectorAll('*')].filter(n => !n.closest('[inert]') && n.getBoundingClientRect().height >= 28)
      const bordered = all.filter(n => parseFloat(getComputedStyle(n).borderTopWidth) > 0 && getComputedStyle(n).borderTopStyle !== 'none')
      return { borders: bordered.length, which: bordered.map(n => n.className).join(' | '), h: el.getBoundingClientRect().height }
    })
    if (style.borders) throw new Error(`${width}: thinking line has ${style.borders} bordered boxes: ${style.which}`)
    if (style.h > 48) throw new Error(`${width}: thinking line is ${style.h}px tall when folded`)
    const lastLi = await page.locator('[role=log] > li').last().getByTestId('thinking-line').count()
    if (!lastLi) throw new Error(`${width}: thinking line is not under the newest message`)

    // C3: user bubble is Indigo #4F46E5 and carries no name.
    const bubble = page.locator('[role=log] > li').filter({ hasText: '签到页的头像在手机上不显示' }).last()
    const bg = await bubble.locator('[data-slot=message-bubble]').evaluate(el => getComputedStyle(el).backgroundColor)
    if (!/rgb\(79, 70, 229\)|#4f46e5|oklch\(0\.51/i.test(bg)) throw new Error(`${width}: user bubble is ${bg}`)
    await expect(bubble).not.toContainText(/\(me\)|我：/)
    if (out) await page.screenshot({ path: `${out}/pm-thinking-${width}.png` })

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(line.getByTestId('thinking-steps').locator('li').first()).toBeVisible()
    await page.waitForTimeout(600)
    if (out) await page.screenshot({ path: `${out}/pm-steps-open-${width}.png` })
    await page.locator('[data-streaming]').last().waitFor({ state: 'detached', timeout: 30000 }).catch(() => {})
    await page.waitForTimeout(500)
    if (out) await page.screenshot({ path: `${out}/pm-done-${width}.png` })
    if (errors.length) throw new Error(errors.join('\n'))
    await page.close()
    console.log(`${width}: ok`)
  }
} finally {
  await browser.close()
}
