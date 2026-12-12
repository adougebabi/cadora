// T-96 kanban design/merge/done lane toggles & persistence: verifies C1-C5 and saves 375/768/1440 screenshots.
// Build with VITE_DATA=mock, then run: node web/e2e/t96-board-lanes.mjs <screenshot-dir>
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })

const browser = await chromium.launch()

async function checkToolbarLayout(page, label) {
  const issues = await page.evaluate(() => {
    const out = []
    const vw = document.documentElement.clientWidth
    if (document.documentElement.scrollWidth > vw + 1) {
      out.push(`page horizontal overflow: ${document.documentElement.scrollWidth} > ${vw}`)
    }
    const search = document.getElementById('board-search')
    const toggles = Array.from(document.querySelectorAll('[data-lane-toggle]'))
    if (!search || toggles.length !== 3) {
      out.push(`missing toolbar elements: search=${!!search} toggles=${toggles.length}`)
      return out
    }
    const sr = search.getBoundingClientRect()
    const toolbar = toggles[0].closest('.border-b')
    const bar = toolbar?.getBoundingClientRect()
    if (!bar) {
      out.push('missing toolbar container')
      return out
    }

    const rects = []
    for (const btn of toggles) {
      const r = btn.getBoundingClientRect()
      rects.push({ key: btn.dataset.laneToggle, r })
      if (r.right > bar.right + 0.5 || r.left < bar.left - 0.5) {
        out.push(`toggle ${btn.dataset.laneToggle} overflows toolbar: [${r.left},${r.right}] vs [${bar.left},${bar.right}]`)
      }
      if (r.right > vw + 0.5 || r.left < -0.5) {
        out.push(`toggle ${btn.dataset.laneToggle} overflows viewport: [${r.left},${r.right}] vw=${vw}`)
      }
      const overlapX = Math.min(sr.right, r.right) - Math.max(sr.left, r.left)
      const overlapY = Math.min(sr.bottom, r.bottom) - Math.max(sr.top, r.top)
      if (overlapX > 1 && overlapY > 1) {
        out.push(`toggle ${btn.dataset.laneToggle} overlaps search input`)
      }
      const span = btn.querySelector('span')
      if (span && span.getClientRects().length > 1) {
        out.push(`toggle ${btn.dataset.laneToggle} text wrapped into ${span.getClientRects().length} lines`)
      }
      if (vw <= 375 && r.height < 43.5) {
        out.push(`375 touch target too small (${Math.round(r.height)}px): ${btn.dataset.laneToggle}`)
      }
    }

    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r
        const b = rects[j].r
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (ox > 0.5 && oy > 0.5) {
          out.push(`toggles overlap: ${rects[i].key} & ${rects[j].key}`)
        }
      }
    }

    // At 375px, all three switches should fit cleanly on one compact row above main lanes
    if (vw <= 375 && rects.length === 3) {
      const tops = rects.map((x) => x.r.top)
      if (Math.max(...tops) - Math.min(...tops) > 4) {
        out.push(`375 toggles wrapped onto multiple rows: tops=${tops.map((n) => Math.round(n)).join(',')}`)
      }
    }

    // Main columns remain visible below toolbar without overlap
    const todo = document.querySelector('section[data-lane="todo"]')?.getBoundingClientRect()
    if (todo && todo.top < bar.bottom - 0.5) {
      out.push(`todo lane overlaps toolbar: todo.top=${todo.top} < bar.bottom=${bar.bottom}`)
    }
    return out
  })
  expect(issues, `C5 toolbar layout (${label})`).toEqual([])
}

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

  for (const theme of ['dark', 'light']) {
    // Reset persisted lane visibility at start of each theme pass
    await page.goto(`${origin}/#/p/cadora/group?tab=board`)
    await page.evaluate((t) => {
      localStorage.removeItem('cadora.board.lanes.v1')
      localStorage.setItem('theme', t)
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.reload()
    await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
    await page.evaluate((t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.waitForTimeout(150)

    const designBtn = page.locator('[data-testid="toggle-design-lane"]')
    const mergeBtn = page.locator('[data-testid="toggle-merge-lane"]')
    const doneBtn = page.locator('[data-testid="toggle-done-lane"]')

    // C1: On load, design/merge/done are hidden by default; switches show label + count
    await expect(designBtn).toBeVisible()
    await expect(mergeBtn).toBeVisible()
    await expect(doneBtn).toBeVisible()
    await expect(designBtn).toHaveText(/设计\s*\(0\)/)
    await expect(mergeBtn).toHaveText(/合并\s*\(0\)/)
    await expect(doneBtn).toHaveText(/已完成\s*\(1\)/)
    await expect(designBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(mergeBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(doneBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(designBtn).not.toHaveAttribute('data-lane-reminder', 'true')
    await expect(mergeBtn).not.toHaveAttribute('data-lane-reminder', 'true')

    const defaultLanes = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(defaultLanes, `C1 default lanes (${theme}@${width})`).toEqual(['todo', 'doing'])

    // C5: Layout & touch target check at 375 (and 768/1440)
    await checkToolbarLayout(page, `cadora-default-${theme}@${width}`)

    if (out && (width === 375 || width === 768 || width === 1440)) {
      await page.screenshot({ path: join(out, `cadora-default-${theme}-${width}.png`) })
    }

    // C2: Clicking design / merge switches expands and collapses the corresponding lane
    await designBtn.click()
    await expect(designBtn).toHaveAttribute('aria-expanded', 'true')
    const withDesign = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(withDesign, `C2 expand design (${theme}@${width})`).toEqual(['todo', 'design', 'doing'])

    await mergeBtn.click()
    await expect(mergeBtn).toHaveAttribute('aria-expanded', 'true')
    const withDesignAndMerge = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(withDesignAndMerge, `C2 expand merge (${theme}@${width})`).toEqual(['todo', 'design', 'doing', 'merge'])

    // Collapse design again
    await designBtn.click()
    await expect(designBtn).toHaveAttribute('aria-expanded', 'false')
    const onlyMerge = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(onlyMerge, `C2 collapse design (${theme}@${width})`).toEqual(['todo', 'doing', 'merge'])

    // C4: Expand done too, then reload -> merge & done stay expanded, design stays collapsed
    await doneBtn.click()
    await expect(doneBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('section[data-lane="done"] [data-task-id="T-50"]')).toBeVisible()

    await page.reload()
    await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
    await page.evaluate((t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.waitForTimeout(150)

    await expect(designBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(mergeBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(doneBtn).toHaveAttribute('aria-expanded', 'true')
    const persistedLanes = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(persistedLanes, `C4 persisted after reload (${theme}@${width})`).toEqual(['todo', 'doing', 'merge', 'done'])

    // Collapse merge and done, expand design, reload -> only design stays expanded
    await mergeBtn.click()
    await doneBtn.click()
    await designBtn.click()
    await page.reload()
    await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
    await expect(designBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(mergeBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(doneBtn).toHaveAttribute('aria-expanded', 'false')
    const persistedLanes2 = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(persistedLanes2, `C4 persisted second reload (${theme}@${width})`).toEqual(['todo', 'design', 'doing'])

    // C3: Switch to `cc` project where design (1) and merge (3) have tasks
    await page.goto(`${origin}/#/p/cc/group?tab=board`)
    await page.locator('[data-testid="kanban-board"] section[data-lane="todo"]').waitFor()
    await page.evaluate((t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.waitForTimeout(150)

    // `cc` defaults to hidden lanes with non-zero count reminders on design (1) and merge (3)
    const ccDefaultLanes = await page
      .locator('[data-testid="kanban-board"] > section')
      .evaluateAll((els) => els.map((e) => e.dataset.lane))
    expect(ccDefaultLanes, `C3 cc default lanes (${theme}@${width})`).toEqual(['todo', 'doing'])

    await expect(designBtn).toHaveText(/设计\s*\(1\)/)
    await expect(mergeBtn).toHaveText(/合并\s*\(3\)/)
    await expect(doneBtn).toHaveText(/已完成\s*\(1\)/)
    await expect(designBtn).toHaveAttribute('data-lane-reminder', 'true')
    await expect(mergeBtn).toHaveAttribute('data-lane-reminder', 'true')
    await expect(designBtn).toHaveAttribute('data-has-tasks', 'true')
    await expect(mergeBtn).toHaveAttribute('data-has-tasks', 'true')

    await checkToolbarLayout(page, `cc-reminders-${theme}@${width}`)

    if (out && (width === 375 || width === 768 || width === 1440)) {
      await page.screenshot({ path: join(out, `cc-reminders-${theme}-${width}.png`) })
    }

    // Expanding design & merge shows T-22 and T-21/T-27/T-31 and clears the hidden reminder badge
    await designBtn.click()
    await mergeBtn.click()
    await expect(designBtn).not.toHaveAttribute('data-lane-reminder', 'true')
    await expect(mergeBtn).not.toHaveAttribute('data-lane-reminder', 'true')
    await expect(page.locator('section[data-lane="design"] [data-task-id="T-22"]')).toBeVisible()
    await expect(page.locator('section[data-lane="merge"] [data-task-id="T-21"]')).toBeVisible()

    if (out && theme === 'dark' && (width === 375 || width === 768 || width === 1440)) {
      await page.screenshot({ path: join(out, `cc-expanded-${theme}-${width}.png`) })
    }
  }

  expect(failures, `no page errors at ${width}`).toEqual([])
  await ctx.close()
}

for (const w of [375, 768, 1440]) {
  await runWidth(w)
}

await browser.close()
console.log('T-96 kanban lane toggles & persistence verification passed (375, 768, 1440; light & dark)')
