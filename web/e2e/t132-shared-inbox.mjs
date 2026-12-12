// VITE_DATA=mock vite build --outDir dist-mock && node e2e/t132-shared-inbox.mjs dist-mock ../artifacts/T-132
import { chromium, expect } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const [build = 'dist-mock', out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'

for (const width of [1280, 768, 375]) {
  for (const colorScheme of ['light', 'dark']) {
    const browser = await chromium.launch({
      args: process.env.CADORA_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [],
    })
    try {
      const page = await browser.newPage({
        colorScheme,
        viewport: { width, height: width === 768 ? 1024 : 860 },
        serviceWorkers: 'block',
      })
      page.setDefaultTimeout(30000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route(origin + '/**', route => {
        const path = new URL(route.request().url()).pathname
        return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path) })
      })

      await page.goto(origin + '/#/p/cadora/group?tab=board')
      const sidebar = page.locator('.rail-sidebar')
      if (width <= 768) {
        await page.getByRole('button', { name: '项目导航', exact: true }).click()
      }
      await expect(sidebar).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)

      const inbox = sidebar.locator('.rail-inbox')
      const title = inbox.locator('strong')
      const badge = inbox.locator('.rail-pending')

      await expect(inbox).toBeVisible()
      // C1: title is strictly "公共收件箱" and does not wrap
      await expect(title).toHaveText('公共收件箱')
      await expect(inbox).not.toContainText('Shared Inbox')
      const titleMetrics = await title.evaluate(el => {
        const style = getComputedStyle(el)
        const rect = el.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(el)
        return {
          lines: range.getClientRects().length,
          height: rect.height,
          lineHeight: parseFloat(style.lineHeight),
          whiteSpace: style.whiteSpace,
        }
      })
      expect(titleMetrics.whiteSpace).toBe('nowrap')
      expect(titleMetrics.lines).toBe(1)
      expect(titleMetrics.height).toBeLessThanOrEqual(titleMetrics.lineHeight + 2)

      // C2: numeric badge + hover tooltip "N 项待处理"
      const badgeText = (await badge.innerText()).trim()
      expect(badgeText).toMatch(/^\d+\+?$/)
      await expect(inbox).not.toContainText('项待处理')
      await badge.hover()
      const tooltip = page.getByRole('tooltip')
      await expect(tooltip).toBeVisible()
      await expect(tooltip).toHaveText(`${badgeText} 项待处理`)
      if (out && width === 1280 && colorScheme === 'light') {
        await page.waitForTimeout(250)
        await page.screenshot({ path: join(out, '1280-light-tooltip.png') })
      }
      await page.mouse.move(width - 4, 4)
      await expect(tooltip).toBeHidden()

      // C3 & C4: avatar top-aligned with title, single-line ellipsis subtitle, fixed row height
      const baseline = await inbox.evaluate(el => {
        const row = el.getBoundingClientRect()
        const av = el.querySelector('.bot-avatar').getBoundingClientRect()
        const ti = el.querySelector('strong').getBoundingClientRect()
        const sub = el.querySelector('small')
        const subStyle = getComputedStyle(sub)
        const subRect = sub.getBoundingClientRect()
        return {
          rowHeight: row.height,
          rowOverflow: el.scrollWidth - el.clientWidth,
          avatarTop: av.top,
          titleTop: ti.top,
          subHeight: subRect.height,
          subLineHeight: parseFloat(subStyle.lineHeight),
          subWhiteSpace: subStyle.whiteSpace,
          subOverflow: subStyle.overflow,
          subEllipsis: subStyle.textOverflow,
        }
      })
      expect(Math.abs(baseline.avatarTop - baseline.titleTop)).toBeLessThanOrEqual(1)
      expect(baseline.subWhiteSpace).toBe('nowrap')
      expect(baseline.subOverflow).toBe('hidden')
      expect(baseline.subEllipsis).toBe('ellipsis')
      expect(baseline.subHeight).toBeLessThanOrEqual(baseline.subLineHeight + 2)
      expect(baseline.rowOverflow).toBeLessThanOrEqual(0)

      // Stress-test C3 & C4 with a very long subtitle and verify row height never changes
      const stressed = await inbox.evaluate(el => {
        const sub = el.querySelector('small')
        const orig = sub.textContent
        sub.textContent = '跨项目待办、验收、异常通知以及超长副标题测试内容，确保任何长度都不会折到第三行且以省略号收尾，同时行高固定不变'
        const rowHeightLong = el.getBoundingClientRect().height
        const subHeightLong = sub.getBoundingClientRect().height
        const truncated = sub.scrollWidth > sub.clientWidth
        const rowOverflowLong = el.scrollWidth - el.clientWidth
        const badgeEl = el.querySelector('.rail-pending')
        badgeEl.style.display = 'none'
        const rowHeightNoBadge = el.getBoundingClientRect().height
        badgeEl.style.display = ''
        sub.textContent = orig
        return { rowHeightLong, subHeightLong, truncated, rowOverflowLong, rowHeightNoBadge }
      })
      expect(stressed.truncated).toBe(true)
      expect(stressed.subHeightLong).toBeLessThanOrEqual(baseline.subLineHeight + 2)
      expect(stressed.rowHeightLong).toBe(baseline.rowHeight)
      expect(stressed.rowHeightNoBadge).toBe(baseline.rowHeight)
      expect(stressed.rowOverflowLong).toBeLessThanOrEqual(0)

      // C5: zero horizontal overflow at 375 / 768 / 1280
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      expect(await sidebar.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)

      if (out) {
        await page.screenshot({ path: join(out, `${width}-${colorScheme}.png`) })
      }

      // Check compact icon rail on desktop
      if (width === 1280 && colorScheme === 'light') {
        await page.getByLabel('收起项目导航').click()
        const rail = page.locator('.rail-compact')
        await expect(rail).toHaveCSS('width', '56px')
        const compactMetrics = await rail.locator('.rail-inbox').evaluate(el => {
          const r = el.getBoundingClientRect()
          const av = el.querySelector('.bot-avatar').getBoundingClientRect()
          return {
            height: r.height,
            centerDelta: Math.abs((av.top + av.height / 2) - (r.top + r.height / 2)),
          }
        })
        expect(compactMetrics.height).toBe(44)
        expect(compactMetrics.centerDelta).toBeLessThanOrEqual(1)
        await expect(rail.locator('.rail-pending')).toHaveText(/^\d+\+?$/)
      }

      expect(errors).toEqual([])
      console.log(`${width} ${colorScheme} OK (rowHeight=${baseline.rowHeight}px, avatarTop-titleTop=${(baseline.avatarTop - baseline.titleTop).toFixed(1)}px)`)
    } finally {
      await browser.close()
    }
  }
}
