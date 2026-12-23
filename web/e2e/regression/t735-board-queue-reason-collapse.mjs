// cadora: T-735 C2 C3 C4
// Build with VITE_DATA=mock, then run with the preview URL and optional screenshot directory.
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
      const card = todo.locator('.task-card[data-task-id="T-91108"]')
      const nextCard = todo.locator('.task-card[data-task-id="T-91108"] + .task-card')
      const noReason = todo.locator('.task-card[data-task-id="T-247"]')
      await expect(card.getByText('队列第 1 位 · 1 级', { exact: true })).toBeVisible()
      await expect(noReason.getByText('切换项目时清空旧标签筛选', { exact: true })).toBeVisible()
      await expect(noReason.getByText(entry, { exact: true })).toHaveCount(0)

      const summary = card.locator('summary').filter({ has: page.getByText(entry, { exact: true }) })
      const disclosure = summary.locator('..')
      const label = summary.getByText(entry, { exact: true })
      const pin = card.getByText('置顶', { exact: true })
      const fold = card.locator('[data-motion-fold][data-card-actions]')
      const body = card.getByText('高优先级 · 手动置顶，开发槽位释放后自动派工', { exact: true })
      await expect(label).toBeVisible()
      await expect(summary).toHaveAccessibleName(entry)
      await expect(summary).toHaveText(entry)
      await expect(pin).toBeVisible()
      await expect(fold).toBeAttached()
      await expect(summary).toHaveAttribute('aria-controls', await fold.getAttribute('id'))
      await expect(card.locator('button, [role="button"]').filter({ hasText: entry })).toHaveCount(0)
      await page.evaluate(() => document.fonts.ready)
      await card.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }))
      const capture = async state => {
        if (!evidence) return
        await expect(card).toBeInViewport({ ratio: 0.99 })
        await page.screenshot({ path: join(evidence, `t735-board-${width}-${state}.png`) })
      }

      const geometry = () => summary.evaluate(summary => {
        const card = summary.closest('.task-card')
        const detail = document.getElementById(summary.getAttribute('aria-controls'))
        const cardRect = card.getBoundingClientRect()
        const arrow = summary.querySelector('svg')
        return [...card.querySelectorAll('*')].filter(el => !detail.contains(el) && !arrow.contains(el)).map(el => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return [x - cardRect.x, y - cardRect.y, width, height]
        })
      })
      const closedGeometry = await geometry()
      const collapsed = await card.boundingBox()
      const closedLabel = await label.boundingBox()
      const trigger = await summary.boundingBox()
      const pinBox = await pin.boundingBox()
      const row = await disclosure.locator('..').boundingBox()
      expect(trigger.x).toBe(row.x)
      expect(trigger.x + trigger.width).toBeLessThan(pinBox.x)
      expect(Math.abs(trigger.y + trigger.height / 2 - (pinBox.y + pinBox.height / 2))).toBeLessThan(1)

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
        const assertHit = (condition, criterion, actual) => {
          if (!condition) {
            console.error(`[T-735 C4] ${criterion}; 实际值: ${JSON.stringify(actual)}`)
            throw new Error(`[T-735 C4] ${criterion}`)
          }
        }
        assertHit(hit.width >= 44, '入口命中区宽度至少 44px', hit)
        assertHit(hit.height >= 44, '入口命中区高度至少 44px', hit)
        assertHit(hit.overlaps.length === 0, '入口不得与相邻可点击元素重叠', hit)
        assertHit(hit.cornersHit, '入口四角均应命中入口本身', hit)
      }

      await expect(disclosure).toHaveJSProperty('open', false)
      await expect(fold).toHaveAttribute('data-open', 'false')
      await expect(body).toBeHidden()
      await capture('collapsed')
      if (width === 1280) {
        const idleInk = await label.evaluate(el => getComputedStyle(el).color)
        await label.hover()
        await expect(label).not.toHaveCSS('color', idleInk)
        await expect(summary).toHaveCSS('text-decoration-line', 'none')
        await expect(label).toHaveCSS('text-decoration-line', 'none')
        await expect(summary).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await capture('hover')
      }
      if (width < 769) await label.tap()
      else await label.click()
      await expect(disclosure).toHaveJSProperty('open', true)
      await expect(fold).toHaveAttribute('data-open', 'true')
      await expect(body).toBeVisible()
      const expandedGeometry = await geometry()
      if (JSON.stringify(expandedGeometry) !== JSON.stringify(closedGeometry)) {
        console.error(`[T-735 C2] 展开后其他卡内元素几何变化; 期望: ${JSON.stringify(closedGeometry)}; 实际: ${JSON.stringify(expandedGeometry)}`)
        throw new Error('[T-735 C2] 展开后其他卡内元素几何变化')
      }
      expect(await label.boundingBox()).toEqual(closedLabel)
      const expanded = await card.boundingBox()
      const detail = await body.boundingBox()
      const following = await nextCard.boundingBox()
      expect(expanded.height).toBeGreaterThan(collapsed.height)
      expect(detail.y).toBeGreaterThanOrEqual(trigger.y + trigger.height)
      expect(detail.y + detail.height).toBeLessThanOrEqual(expanded.y + expanded.height)
      expect(expanded.y + expanded.height).toBeLessThanOrEqual(following.y)
      if (width === 1280) await page.mouse.move(0, 0)
      await capture('expanded')

      if (width < 769) await label.tap()
      else await label.click()
      await expect(disclosure).toHaveJSProperty('open', false)
      await expect(fold).toHaveAttribute('data-open', 'false')
      await expect(body).toBeHidden()
      await expect.poll(async () => (await card.boundingBox()).height).toBe(collapsed.height)
      const recollapsedGeometry = await geometry()
      if (JSON.stringify(recollapsedGeometry) !== JSON.stringify(closedGeometry)) {
        console.error(`[T-735 C2] 收起后其他卡内元素几何变化; 期望: ${JSON.stringify(closedGeometry)}; 实际: ${JSON.stringify(recollapsedGeometry)}`)
        throw new Error('[T-735 C2] 收起后其他卡内元素几何变化')
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
