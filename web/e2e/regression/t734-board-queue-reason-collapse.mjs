// cadora: T-734 C1 C2 C3 C4 C5
// Build with VITE_DATA=mock, then run with [preview URL or ""] [screenshot directory].
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.argv[2]?.replace(/\/$/, '') || undefined
const evidence = process.argv[3]
const base = preview ?? 'http://cadora.test'
const entry = '排队原因'
if (evidence) await mkdir(evidence, { recursive: true })
const browser = await chromium.launch()

try {
  for (const width of evidence ? [375, 390, 1280] : [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 769, reducedMotion: 'reduce', serviceWorkers: 'block' })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/#/p/cadora/group?tab=board`)
      const board = page.getByTestId('kanban-board')
      if (width < 769) {
        const todoTab = page.getByRole('tab', { name: /^待办/ })
        await todoTab.click()
        await expect(todoTab).toHaveAttribute('aria-selected', 'true')
      }

      // Wait for the built-in ranked task and a separate task with no queue reason.
      const todo = board.locator('[data-lane-list="todo"]')
      const card = todo.locator('.task-card[data-task-id="T-91119"]')
      const noReason = todo.locator('.task-card[data-task-id="T-247"]')
      await expect(card.getByText('队列第 2 位 · 2 级', { exact: true })).toBeVisible()
      await expect(noReason.getByText('切换项目时清空旧标签筛选', { exact: true })).toBeVisible()
      await expect(noReason.getByText(entry, { exact: true })).toHaveCount(0)

      const summary = card.locator('summary').filter({ hasText: entry })
      const fold = summary.locator('..')
      await expect(summary).toHaveText(entry)
      await expect(card.locator('button, [role="button"]').filter({ hasText: entry })).toHaveCount(0)
      await page.evaluate(() => document.fonts.ready)
      await card.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }))
      const capture = async state => {
        if (!evidence || width === 375) return
        await expect(card).toBeInViewport({ ratio: 0.99 })
        await page.screenshot({ path: join(evidence, `t734-board-${width}-${state}.png`) })
      }

      const geometry = () => card.evaluate((node, label) => {
        const summary = [...node.querySelectorAll('summary')].find(el => el.textContent.trim() === label)
        const fold = summary.parentElement
        const cardRect = node.getBoundingClientRect()
        return [...node.querySelectorAll('*')].filter(el => el === summary || !fold.contains(el)).map(el => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return [x - cardRect.x, y - cardRect.y, width, height]
        })
      }, entry)
      const closedGeometry = await geometry()
      const collapsed = await card.boundingBox()

      if (width === 375) {
        const hit = await summary.evaluate(el => {
          const { left, right, top, bottom, width, height } = el.getBoundingClientRect()
          const neighbors = el.closest('.task-card').querySelectorAll('button, [role="button"], [role="tab"], a[href], input, summary')
          const overlaps = [...neighbors].filter(other => {
            if (other === el || getComputedStyle(other).visibility === 'hidden') return false
            const box = other.getBoundingClientRect()
            return box.width && box.height && left < box.right && right > box.left && top < box.bottom && bottom > box.top
          })
          const corners = [[left + 1, top + 1], [right - 1, top + 1], [left + 1, bottom - 1], [right - 1, bottom - 1]]
          return { width, height, overlaps: overlaps.map(other => other.textContent.trim()), cornersHit: corners.every(([x, y]) => el.contains(document.elementFromPoint(x, y))) }
        })
        expect(hit.width).toBeGreaterThanOrEqual(44)
        expect(hit.height).toBeGreaterThanOrEqual(44)
        expect(hit.overlaps).toEqual([])
        expect(hit.cornersHit).toBe(true)
      }

      const body = fold.getByText('中优先级 · 按创建顺序，开发槽位释放后自动派工', { exact: true })
      await expect(fold).toHaveJSProperty('open', false)
      await expect(body).toBeHidden()
      await capture('collapsed')
      await summary.click()
      await expect(fold).toHaveJSProperty('open', true)
      await expect(body).toBeVisible()
      expect(await geometry()).toEqual(closedGeometry)
      const expanded = await card.boundingBox()
      const detail = await body.boundingBox()
      const trigger = await summary.boundingBox()
      const nextCard = await noReason.boundingBox()
      expect(expanded.height).toBeGreaterThan(collapsed.height)
      expect(detail.y).toBeGreaterThanOrEqual(trigger.y + trigger.height)
      expect(detail.y + detail.height).toBeLessThanOrEqual(expanded.y + expanded.height)
      expect(expanded.y + expanded.height).toBeLessThanOrEqual(nextCard.y)
      await capture('expanded')

      await summary.click()
      await expect(fold).toHaveJSProperty('open', false)
      await expect(body).toBeHidden()
      await expect.poll(async () => (await card.boundingBox()).height).toBe(collapsed.height)
      expect(await geometry()).toEqual(closedGeometry)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
