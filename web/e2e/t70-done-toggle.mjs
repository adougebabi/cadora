// T-70 kanban done-lane toggle: verifies C1-C5 and saves 375/768 screenshots.
// Build with VITE_DATA=mock, then run: node web/e2e/t70-done-toggle.mjs <screenshot-dir>
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })

const browser = await chromium.launch()

async function runWidth(width) {
  const mobile = width === 375
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  const page = await ctx.newPage()
  const failures = []
  page.on('pageerror', (e) => failures.push(e.message))
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith('/api/')) {
      failures.push(`unexpected api call: ${pathname}`)
      await route.abort()
      return
    }
    await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
  })

  // Dark theme first (matches reference image I-7), plus light theme check for 375/768
  for (const theme of ['dark', 'light']) {
    await page.addInitScript((t) => localStorage.setItem('cadora.theme', t), theme)
    await page.goto(`${origin}/#/p/cadora/group?tab=board`)
    await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
    await page.evaluate((t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.waitForTimeout(200)

    const toggle = page.locator('[data-testid="toggle-done-lane"]')
    await expect(toggle).toBeVisible()

    // C1: Default collapsed, shows 「已完成 (1)」, done tasks not shown in board
    await expect(toggle).toHaveText(/已完成\s*\(1\)/)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const lanesCollapsed = await page.locator('[data-testid="kanban-board"] > section').evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(lanesCollapsed, `C1 default lanes (${theme}@${width})`).toEqual(['todo', 'design', 'doing', 'merge'])
    await expect(page.locator('[data-testid="kanban-board"] [data-task-id="T-50"]')).toHaveCount(0)

    // Verify arrow is not rotated when collapsed
    const arrowCollapsed = await toggle.locator('svg').last().evaluate((el) => el.classList.contains('rotate-180'))
    expect(arrowCollapsed, `C1 chevron collapsed (${theme}@${width})`).toBe(false)

    // C5 (at 375, also verify no overflow/overlap at all widths)
    const toolbarCheck = await page.evaluate(() => {
      const issues = []
      const vw = document.documentElement.clientWidth
      if (document.documentElement.scrollWidth > vw + 1) {
        issues.push(`page horizontal overflow: ${document.documentElement.scrollWidth} > ${vw}`)
      }
      const search = document.getElementById('board-search')
      const toggleBtn = document.querySelector('[data-testid="toggle-done-lane"]')
      const toolbar = toggleBtn?.closest('.border-b')
      if (!search || !toggleBtn || !toolbar) {
        issues.push('missing toolbar elements')
        return issues
      }
      const sr = search.getBoundingClientRect()
      const tr = toggleBtn.getBoundingClientRect()
      const bar = toolbar.getBoundingClientRect()
      if (tr.right > bar.right + 0.5 || tr.left < bar.left - 0.5) {
        issues.push(`toggle overflows toolbar: toggle=[${tr.left},${tr.right}] bar=[${bar.left},${bar.right}]`)
      }
      if (tr.right > vw + 0.5 || tr.left < -0.5) {
        issues.push(`toggle overflows viewport: toggle=[${tr.left},${tr.right}] vw=${vw}`)
      }
      // Button must not obscure search box
      const overlapX = Math.min(sr.right, tr.right) - Math.max(sr.left, tr.left)
      const overlapY = Math.min(sr.bottom, tr.bottom) - Math.max(sr.top, tr.top)
      if (overlapX > 1 && overlapY > 1) {
        issues.push(`toggle overlaps search input: overlap=${overlapX}x${overlapY}`)
      }
      // Button text must not wrap onto multiple lines
      const span = toggleBtn.querySelector('span')
      if (span && span.getClientRects().length > 1) {
        issues.push(`toggle text wrapped into ${span.getClientRects().length} lines`)
      }
      // New task button and toggle button stay on the same row and do not overlap
      const actionGroup = toggleBtn.parentElement
      const buttons = Array.from(actionGroup?.querySelectorAll('button') ?? [])
      for (const b of buttons) {
        const br = b.getBoundingClientRect()
        if (br.right > vw + 0.5 || br.left < -0.5) {
          issues.push(`action button overflows viewport: ${b.textContent?.trim()}`)
        }
        if (vw <= 375 && br.height < 43.5) {
          issues.push(`375 touch target too small (${Math.round(br.height)}px): ${b.textContent?.trim()}`)
        }
      }
      if (buttons.length === 2) {
        const [b1, b2] = buttons.map((b) => b.getBoundingClientRect())
        if (Math.abs(b1.top - b2.top) > 4) {
          issues.push(`action buttons wrapped to separate rows: top1=${b1.top} top2=${b2.top}`)
        }
        if (b1.right > b2.left + 0.5) {
          issues.push(`action buttons overlap: right1=${b1.right} left2=${b2.left}`)
        }
      }
      return issues
    })
    expect(toolbarCheck, `C5 toolbar layout (${theme}@${width})`).toEqual([])

    if (out && theme === 'dark' && (width === 375 || width === 768 || width === 1440)) {
      await page.screenshot({ path: join(out, `board-collapsed-${width}.png`) })
    }

    // C2: Click toggle -> expands done column immediately after merge, shows done task card T-50
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const arrowExpanded = await toggle.locator('svg').last().evaluate((el) => el.classList.contains('rotate-180'))
    expect(arrowExpanded, `C2 chevron rotated (${theme}@${width})`).toBe(true)
    const lanesExpanded = await page.locator('[data-testid="kanban-board"] > section').evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(lanesExpanded, `C2 expanded lanes (${theme}@${width})`).toEqual(['todo', 'design', 'doing', 'merge', 'done'])
    await expect(page.locator('section[data-lane="done"] [data-task-id="T-50"]')).toBeVisible()

    // On wide desktop, done lane is visually to the right of merge lane
    if (width >= 1280) {
      const pos = await page.evaluate(() => {
        const m = document.querySelector('section[data-lane="merge"]').getBoundingClientRect()
        const d = document.querySelector('section[data-lane="done"]').getBoundingClientRect()
        return { mergeRight: m.right, doneLeft: d.left, sameRow: Math.abs(m.top - d.top) < 2 }
      })
      expect(pos.sameRow && pos.doneLeft >= pos.mergeRight - 1, `C2 done lane right of merge @${width}`).toBe(true)
    }

    if (out && (width === 375 || width === 768 || width === 1440)) {
      await page.waitForTimeout(220)
      if (width !== 1440) {
        const neededH = await page.evaluate(() => {
          const panel = document.querySelector('[role="tabpanel"]:not([hidden])')
          const headerH = document.querySelector('header')?.getBoundingClientRect().height ?? 64
          const tabsH = 44
          return Math.max(900, Math.ceil((panel?.scrollHeight ?? 900) + headerH + tabsH + 16))
        })
        await page.setViewportSize({ width, height: neededH })
        await page.waitForTimeout(150)
      }
      if (theme === 'dark') {
        await page.screenshot({ path: join(out, `board-expanded-${width}.png`) })
      } else if (width === 375 || width === 768) {
        await page.screenshot({ path: join(out, `board-light-expanded-${width}.png`) })
      }
      if (width !== 1440) {
        await page.setViewportSize({ width, height: 900 })
      }
    }

    // C3: Click again -> collapses done column
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('section[data-lane="done"]')).toHaveCount(0)

    // Expand then reload -> defaults back to collapsed
    await toggle.click()
    await expect(page.locator('section[data-lane="done"]')).toHaveCount(1)
    await page.reload()
    await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
    await expect(page.locator('[data-testid="toggle-done-lane"]')).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('section[data-lane="done"]')).toHaveCount(0)

    // C4: Zero done tasks -> displays 「已完成 (0)」 and remains clickable
    if (theme === 'dark') {
      await page.goto(`${origin}/#/p/empty-zero/group?tab=board`)
      await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
      const zeroToggle = page.locator('[data-testid="toggle-done-lane"]')
      await expect(zeroToggle).toHaveText(/已完成\s*\(0\)/)
      await expect(zeroToggle).toBeEnabled()
      await expect(zeroToggle).toHaveAttribute('aria-expanded', 'false')
      await zeroToggle.click()
      await expect(zeroToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator('section[data-lane="done"]')).toBeVisible()
      await expect(page.locator('section[data-lane="done"]')).toContainText('暂无已完成任务')
    }
  }

  expect(failures, `no page errors at ${width}`).toEqual([])
  await ctx.close()
}

for (const w of [375, 768, 1440]) {
  await runWidth(w)
}

await browser.close()
console.log('T-70 kanban done-lane toggle verification passed (375, 768, 1440; light & dark)')
