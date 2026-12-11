// T-47 browser check: parent/sub-task display on the board and in the detail, at 375 and 768 px.
// Usage: VITE_DATA=mock pnpm build && pnpm preview --port 4947, then node e2e/t47-subtasks.mjs http://localhost:4947 <outDir>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out] = process.argv.slice(2)
if (!base || !out) {
  console.error('usage: node e2e/t47-subtasks.mjs <baseURL> <outDir>')
  process.exit(1)
}
fs.mkdirSync(out, { recursive: true })

const problems = []
const check = (cond, msg) => {
  console.log(`  ${cond ? '✔' : '✖'} ${msg}`)
  if (!cond) problems.push(msg)
}

const browser = await chromium.launch()
for (const width of [375, 768]) {
  console.log(`${width}px:`)
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, hasTouch: width < 768, isMobile: width < 768 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => problems.push(`${width} pageerror: ${e.message}`))

  await page.goto(`${base}/#/p/cc/group?tab=board`)
  await page.locator('[data-testid="kanban-board"]').waitFor()

  // C1: the parent card shows done/total.
  const parent = page.locator('li[data-task-id="T-28"]')
  check((await parent.locator('[data-subtask-progress]').getAttribute('data-subtask-progress')) === '1/3', 'C1: T-28 card shows sub-task progress 1/3')
  check((await parent.textContent()).includes('子任务 1/3'), 'C1: progress text reads 子任务 1/3')

  // C3: sub-tasks have no card of their own in any lane, and stay folded until expanded.
  const ownCards = await page.locator('[data-lane-list] > li[data-task-id]').evaluateAll((els) => els.map((e) => e.dataset.taskId))
  check(!['T-23', 'T-17', 'T-25', 'T-32', 'T-33'].some((id) => ownCards.includes(id)), 'C3: sub-tasks take no separate card')
  const toggle = parent.locator('[data-subtask-toggle]')
  check((await toggle.getAttribute('aria-expanded')) === 'false', 'C3: folded by default')
  const list = parent.locator('[data-subtask-list]')
  const foldHeight = () => parent.locator('.board-fold').evaluate((el) => el.getBoundingClientRect().height)
  check((await foldHeight()) < 1 && (await list.locator('xpath=..').getAttribute('inert')) !== null, 'C3: folded rows hidden and out of the tab order')

  // C4: every sub-task done → success hint on the parent card.
  const doneParent = page.locator('li[data-task-id="T-31"] [data-subtask-progress]')
  check((await doneParent.getAttribute('data-all-done')) === 'true' && (await doneParent.textContent()).includes('已全部完成'), 'C4: T-31 shows 已全部完成')

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  check(overflow <= 0, `no horizontal overflow (${overflow}px)`)
  await parent.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${out}/board-${width}-folded.png`, fullPage: true })

  await toggle.click()
  await page.waitForTimeout(350)
  check((await toggle.getAttribute('aria-expanded')) === 'true', 'C3: expands on click')
  const rows = await list.locator('li[data-subtask-id]').evaluateAll((els) => els.map((e) => e.dataset.subtaskId))
  check(rows.join(',') === 'T-23,T-17,T-25', `C3: expanded rows ${rows.join(',')}`)
  check((await foldHeight()) > 100, 'C3: rows visible once expanded')
  await page.screenshot({ path: `${out}/board-${width}-expanded.png`, fullPage: true })

  // C2: the parent detail lists every sub-task with its state, grouped, and each opens its own detail.
  await page.goto(`${base}/#/p/cc/task/T-28`)
  const section = page.locator('[data-subtask-section]')
  await section.waitFor()
  const groups = await section.locator('[data-subtask-group]').evaluateAll((els) => els.map((e) => e.dataset.subtaskGroup))
  check(groups.join(',') === 'running,ready,done', `C2: groups ${groups.join(',')}`)
  const ids = await section.locator('a[data-subtask-id]').evaluateAll((els) => els.map((e) => e.dataset.subtaskId))
  check(ids.length === 3 && ['T-23', 'T-17', 'T-25'].every((id) => ids.includes(id)), 'C2: all 3 sub-tasks listed')
  check((await section.textContent()).includes('正在开发') || (await section.textContent()).includes('开发中'), 'C2: rows show each state')
  await page.screenshot({ path: `${out}/detail-${width}-parent.png`, fullPage: true })

  await section.locator('a[data-subtask-id="T-17"]').click()
  await page.waitForURL(/task\/T-17/)
  const back = page.locator('a[data-parent-link]')
  await back.waitFor()
  check((await back.textContent()).includes('T-28'), 'C2: sub-task detail opens and links back to its parent')
  await page.screenshot({ path: `${out}/detail-${width}-subtask.png`, fullPage: false })

  await page.goto(`${base}/#/p/cc/task/T-31`)
  await page.locator('[data-subtask-section]').waitFor()
  check((await page.locator('section:has([data-subtask-section]) [data-all-done="true"]').count()) === 1, 'C4: parent detail shows all-done hint')
  await ctx.close()
}
await browser.close()

if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log('\nall checks passed')
