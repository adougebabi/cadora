// From web/: VITE_DATA=mock pnpm build && node e2e/t94-subtasks.mjs ../artifacts/T-94
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const board = origin + '/#/p/cc/group?tab=board'
const out = process.argv[2]
const browser = await chromium.launch()

async function check(width, theme) {
  const page = await browser.newPage({
    viewport: { width, height: 960 }, hasTouch: width === 375, isMobile: width === 375,
    reducedMotion: 'reduce', colorScheme: theme,
  })
  page.setDefaultTimeout(5000)
  await page.route(origin + '/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) })
  })
  await page.goto(board)
  const parent = page.locator('li[data-task-id="T-28"]')
  const toggle = parent.locator('[data-subtask-toggle]')
  const progress = toggle.locator('[data-subtask-progress]')
  const links = parent.getByRole('link', { name: '属于 T-28' })

  // C1, C2, C5 (C-19, U-15, P-04)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(parent.locator('.board-fold')).toHaveCSS('height', '0px')
  await expect(parent.locator('.board-fold > div')).toHaveAttribute('inert', '')
  await expect(progress).toContainText('子任务 1/3')
  expect(await progress.evaluate(el => {
    const track = el.lastElementChild
    return track.firstElementChild.offsetWidth / track.offsetWidth
  })).toBeCloseTo(1 / 3)
  expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'dark')

  // C4 (C-11): cc has 12 top-level cards, including one merged, and five children.
  async function counts() {
    await expect(page.getByRole('tab', { name: '任务看板 (12)' })).toBeVisible()
    await expect(page.getByTestId('status-filters').locator('.filter-count')).toHaveText(['(11)', '(3)', '(3)', '(1)'])
    for (const [lane, n] of [['todo', '4'], ['doing', '3']]) {
      await expect(page.getByTestId('lane-count-' + lane)).toHaveText(n)
      if (width === 375) await expect(page.getByTestId('lane-tab-count-' + lane)).toHaveText(n)
    }
  }
  await counts()
  await toggle.click()
  await expect(links).toHaveCount(0)
  await expect(parent.locator('[data-subtask-id]')).toHaveCount(3)
  await counts()
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(parent.locator('[data-subtask-id]').last()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  if (out) await page.screenshot({ path: join(out, `board-${theme}-${width}.png`) })

  // C3 (U-39, U-71): the two destinations are independent.
  await parent.locator('a[href$="/task/T-28"]').first().click()
  await expect(page.locator('[data-subtask-section]')).toBeVisible()
  await expect(page).toHaveURL(/task\/T-28$/)
  await page.goBack()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await parent.getByRole('link', { name: /T-17/ }).click()
  await expect(page).toHaveURL(/task\/T-17$/)
  await page.goBack()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  // C-19: a label that excludes the parent leaves an independent child card.
  await page.getByTestId('label-filters').getByRole('button', { name: '技术债' }).click()
  await expect(parent).toHaveCount(0)
  await page.locator('[data-task-id="T-23"]').getByRole('link', { name: '属于 T-28' }).click()
  await expect(page).toHaveURL(/task\/T-28$/)
  await page.goto(origin + '/#/p/cc/group?tab=queue')
  await page.getByRole('link', { name: '属于 T-28' }).click()
  await expect(page).toHaveURL(/task\/T-28$/)
  await page.close()
  console.log(width, theme, 'passed')
}

try {
  for (const width of [375, 768]) {
    for (const theme of ['light', 'dark']) await check(width, theme)
  }
} finally {
  await browser.close()
}
