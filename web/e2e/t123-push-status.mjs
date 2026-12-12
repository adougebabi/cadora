// T-123 browser verification: C1–C4 on task cards and task detail at 375px and 768px.
// Build with VITE_DATA=mock pnpm --dir web build, then run:
//   node web/e2e/t123-push-status.mjs artifacts/T-123
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'

const browser = await chromium.launch({
  args: process.env.CADORA_SINGLE_PROCESS ? ['--no-zygote', '--single-process', '--disable-gpu', '--disable-software-rasterizer'] : [],
})

try {
  for (const width of [375, 768]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 2,
      isMobile: width === 375,
      hasTouch: width === 375,
      serviceWorkers: 'block',
    })
    await context.route(`${origin}/**`, (route) => {
      const { pathname } = new URL(route.request().url())
      return route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
    })

    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))

    // 1. Kanban board: C1 (branch on cards) & C3 (unpushed capsule without overlapping other card content)
    await page.goto(`${origin}/#/p/cc/group?tab=board`)
    const board = page.getByTestId('kanban-board')
    await board.locator('li[data-task-id="T-21"]').waitFor()

    const card = (id) => board.locator(`li[data-task-id="${id}"]`)

    // C1: tasks with branches show branch names; tasks without branches do not render empty branch row
    await expect(card('T-21').locator('[data-branch-name="cadora/T-21"]')).toContainText('cadora/T-21')
    await expect(card('T-21').locator('[data-push-status="unpushed"]')).toHaveCount(0)
    await expect(card('T-28').locator('[data-task-branch]')).toHaveCount(0)

    // C3: unpushed tasks show warning capsule「未推送」with icon + text and do not obscure card info
    for (const id of ['T-18', 'T-19', 'T-27']) {
      const c = card(id)
      const branch = c.locator(`[data-branch-name="cadora/${id}"]`)
      const badge = c.locator('[data-push-status="unpushed"]')
      await expect(branch).toBeVisible()
      await expect(badge).toHaveText('未推送')
      await expect(badge).toHaveAttribute('data-pill', 'warning')
      await expect(badge.locator('svg')).toHaveCount(1)

      const overlapIssues = await c.evaluate((li) => {
        const issues = []
        const cardRect = li.getBoundingClientRect()
        if (li.scrollWidth > li.clientWidth + 1) {
          issues.push(`card horizontal overflow: ${li.scrollWidth} > ${li.clientWidth}`)
        }
        const badgeEl = li.querySelector('[data-push-status="unpushed"]')
        const badgeRect = badgeEl.getBoundingClientRect()
        if (badgeRect.right > cardRect.right + 1 || badgeRect.left < cardRect.left - 1) {
          issues.push('unpushed badge overflows card')
        }
        const siblings = [
          li.querySelector('h4'),
          li.querySelector('[data-branch-name]'),
          li.querySelector('[data-tag="priority"]'),
          li.querySelector('[data-tag="difficulty"]'),
          li.querySelector('[data-drag-handle]'),
          li.querySelector('[data-pin-button]'),
        ].filter(Boolean)
        for (const el of siblings) {
          const r = el.getBoundingClientRect()
          const ox = Math.min(r.right, badgeRect.right) - Math.max(r.left, badgeRect.left)
          const oy = Math.min(r.bottom, badgeRect.bottom) - Math.max(r.top, badgeRect.top)
          if (ox > 1 && oy > 1) {
            issues.push(`unpushed badge overlaps ${el.tagName} (${el.textContent?.trim()})`)
          }
        }
        return issues
      })
      expect(overlapIssues, `C3 card ${id} at ${width}px`).toEqual([])
    }

    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (out) {
      await card('T-27').scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(out, `board-${width}.png`), fullPage: true })
    }

    // 2. Task detail — C2: pushed task (T-21) shows branch, short commit SHA, and push time
    await page.goto(`${origin}/#/p/cc/task/T-21`)
    const contextCard = page.locator('aside section').filter({ has: page.locator('header h2', { hasText: '代码上下文' }) })
    await expect(contextCard.locator('[data-task-branch-detail]')).toHaveText('cadora/T-21')
    await expect(contextCard.locator('[data-push-status="pushed"]')).toContainText('已推送')
    const commitEl = contextCard.locator('[data-task-commit]')
    await expect(commitEl).toHaveText('3f2a9c1')
    await expect(commitEl).toHaveAttribute('title', '3f2a9c18d4e5')
    const pushedAtEl = contextCard.locator('[data-task-pushed-at]')
    await expect(pushedAtEl).toBeVisible()
    const pushedText = (await pushedAtEl.textContent())?.trim() ?? ''
    expect(pushedText).not.toBe('')
    expect(pushedText).not.toBe('0')
    expect(pushedText).not.toBe('未知')
    await expect(pushedAtEl).toHaveAttribute('datetime', /.+/)
    await expect(page.locator('section').filter({ hasText: '运行记录' }).locator('[data-slot="skeleton"]')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (out) {
      await page.screenshot({ path: join(out, `detail-pushed-${width}.png`), fullPage: true })
    }

    // 3. Task detail — C3 + C4: unpushed task (T-27) shows「未推送」pill, short commit, and「未知」for missing push time
    await page.goto(`${origin}/#/p/cc/task/T-27`)
    await expect(page.locator('[data-push-status="unpushed"]')).toHaveCount(2) // header + Code Context
    await expect(contextCard.locator('[data-task-branch-detail]')).toHaveText('cadora/T-27')
    await expect(contextCard.locator('[data-push-status="unpushed"]')).toHaveText('未推送')
    await expect(contextCard.locator('[data-push-status="unpushed"]')).toHaveAttribute('data-pill', 'warning')
    await expect(contextCard.locator('[data-task-commit]')).toHaveText('b7e3d90')
    await expect(contextCard.locator('[data-task-pushed-at]')).toHaveText('未知')
    await expect(page.locator('section').filter({ hasText: '运行记录' }).locator('[data-slot="skeleton"]')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (out) {
      await page.screenshot({ path: join(out, `detail-unpushed-${width}.png`), fullPage: true })
    }

    // 4. Task detail — C4: missing commit & push time (T-20) shows「未知」, never blank or 0
    await page.goto(`${origin}/#/p/cc/task/T-20`)
    await expect(contextCard.locator('[data-task-branch-detail]')).toHaveText('cadora/T-20')
    await expect(contextCard.locator('[data-task-commit]')).toHaveText('未知')
    await expect(contextCard.locator('[data-task-pushed-at]')).toHaveText('未知')
    const overflowEls = await contextCard.locator('*').evaluateAll((els) =>
      els.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    )
    expect(overflowEls, `C4 overflow at ${width}px`).toEqual([])

    // 5. Dark mode sanity check on board and detail
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await expect(contextCard.locator('[data-task-commit]')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

    expect(errors).toEqual([])
    await context.close()
    console.log(`${width}px: C1–C4 passed`)
  }
} finally {
  await browser.close()
}
