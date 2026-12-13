// T-194 regression: at 375px the 进行中 lane shows a visible「验收中」badge on the verifying card
// (even while it has run progress), not on the developing card, and survives lane toggles and reload.
// Checks rendered card text, not only which lane a task lands in.
// Build with VITE_DATA=mock, then run: node web/e2e/t194-verifying-badge.mjs <screenshot-dir>
import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })

const VERIFYING = 'T-20' // mock: state verifying, with execution progress
const DEVELOPING = 'T-19' // mock: state developing, same lane

const problems = []
const check = (cond, msg) => {
  console.log(`  ${cond ? '✔' : '✖'} ${msg}`)
  if (!cond) problems.push(msg)
}

const browser = await chromium.launch()

for (const width of [375, 768]) {
  console.log(`${width}px:`)
  const mobile = width === 375
  const ctx = await browser.newContext({
    viewport: { width, height: 812 },
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => check(false, `pageerror: ${e.message}`))
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith('/api/')) return route.abort()
    await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
  })
  await page.goto(`${origin}/#/p/cc/group?tab=board`)
  await page.evaluate(() => localStorage.removeItem('cadora.board.lanes.v1'))
  await page.reload()

  const doing = page.locator('section[data-lane="doing"]')
  const card = (id) => doing.locator(`[data-lane-list="doing"] > li[data-task-id="${id}"]`)

  const inspect = async (label) => {
    await doing.waitFor({ state: 'attached' })
    if (mobile) {
      await page.locator('[data-lane-tab="doing"]').tap()
      await page.waitForTimeout(700)
    }
    const v = card(VERIFYING)
    const d = card(DEVELOPING)
    // Wait for the mock data to render after a reload instead of reading an empty lane.
    await v.waitFor({ timeout: 5000 }).catch(() => {})
    const vBadge = v.getByText('验收中', { exact: true })
    check((await v.count()) === 1, `${label}: ${VERIFYING} is a card in 进行中`)
    check(await vBadge.isVisible(), `${label}: ${VERIFYING} card shows visible「验收中」`)
    const progress = v.locator('progress[aria-label="运行进度"]')
    check(await progress.isVisible(), `${label}: ${VERIFYING} run progress still visible next to the badge`)
    check((await v.innerText()).includes('运行中'), `${label}: ${VERIFYING} keeps the 运行中 pill`)
    if (await vBadge.isVisible()) {
      const fits = await vBadge.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const c = el.closest('li').getBoundingClientRect()
        return r.width > 0 && r.left >= c.left - 0.5 && r.right <= c.right + 0.5
      })
      check(fits, `${label}: badge sits fully inside the card`)
    }
    check((await d.count()) === 1, `${label}: ${DEVELOPING} is a card in 进行中`)
    check(!(await d.innerText()).includes('验收中'), `${label}: ${DEVELOPING} card has no「验收中」`)

    const listed = await doing.locator('[data-lane-list="doing"] > li[data-task-id]').evaluateAll((els) => els.map((e) => e.dataset.taskId))
    const once = (id) => listed.filter((x) => x === id).length === 1
    check(once(VERIFYING) && once(DEVELOPING), `${label}: each card listed once (${listed.join(', ')})`)
    const header = Number(await page.locator('[data-testid="lane-count-doing"]').innerText())
    check(header === listed.length + (await doing.locator('section[aria-label="等待中"] [data-task-id]').count()), `${label}: lane count ${header} matches cards`)
    if (mobile) {
      const tab = Number(await page.locator('[data-testid="lane-tab-count-doing"]').innerText())
      check(tab === header, `${label}: tab count ${tab} matches lane count`)
    }
  }

  await inspect('default')
  if (out) await page.screenshot({ path: join(out, `t194-board-${width}.png`) })

  // C3: toggling design / merge / done lanes, then reload.
  for (const lane of ['design', 'merge', 'done']) {
    await page.locator(`[data-testid="toggle-${lane}-lane"]`).click()
    await page.waitForTimeout(200)
    await inspect(`show ${lane}`)
  }
  await page.reload()
  await inspect('after reload')
  for (const lane of ['design', 'merge', 'done']) {
    await page.locator(`[data-testid="toggle-${lane}-lane"]`).click()
    await page.waitForTimeout(200)
    await inspect(`hide ${lane}`)
  }
  await ctx.close()
}

await browser.close()
if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('\nall checks passed')
