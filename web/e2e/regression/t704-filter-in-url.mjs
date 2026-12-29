// cadora: T-706 C2
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const boardUrl = `${base}/#/p/cadora/group?tab=board`
const browser = await chromium.launch()

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const nav = page.getByRole('tablist', { name: '项目导航' })
  const board = page.getByTestId('kanban-board')
  const search = page.locator('#board-search')
  const task = board.locator('.task-card[data-task-id="T-91119"]')
  const intervention = page.locator('[data-status-filter="intervention"]')
  const all = page.locator('[data-status-filter="all"]')
  const label = page.getByTestId('label-filter-button')

  await page.goto(boardUrl)
  await expect(task).toBeVisible()
  await search.fill('T-91119')
  await expect(page).toHaveURL(/\bq=T-91119\b/)
  await label.click()
  await page.getByRole('menuitemradio', { name: '体验' }).click()
  await expect(page).toHaveURL(/\blabel=/)
  await expect(task).toBeVisible()
  await expect(board.locator('.task-card')).toHaveCount(1)

  await intervention.click()
  await expect(page).toHaveURL(/\bstatus=intervention\b/)
  await expect(search).toHaveValue('T-91119')
  await expect(board.locator('.task-card')).toHaveCount(0)

  await page.reload()
  await expect(search).toHaveValue('T-91119')
  await expect(intervention).toHaveAttribute('aria-pressed', 'true')
  await expect(label).toHaveText('体验')
  await expect(board.locator('.task-card')).toHaveCount(0)

  await nav.getByRole('tab', { name: /^项目知识/ }).click()
  await expect(page).toHaveURL(/\/knowledge$/)
  await page.goBack()
  await expect(intervention).toHaveAttribute('aria-pressed', 'true')
  await expect(search).toHaveValue('T-91119')

  await nav.getByRole('tab', { name: /^项目知识/ }).click()
  await expect(page).toHaveURL(/\/knowledge$/)
  await nav.getByRole('tab', { name: /^任务看板/ }).click()
  await expect(page).toHaveURL(boardUrl)
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(search).toHaveValue('')
  await expect(label).toHaveAttribute('aria-pressed', 'false')
  await expect(task).toBeVisible()

  await page.goto(`${base}/#/inbox`)
  const inbox = page.locator('[data-ui-chips][aria-label="筛选收件箱"]')
  const decisions = inbox.getByRole('button', { name: /^需你拍板/ })
  const exceptions = page.locator('#inbox-group-exceptions')
  await expect(exceptions).toBeVisible()
  await decisions.click()
  await expect(page).toHaveURL(/\bfilter=decisions\b/)
  await page.reload()
  await expect(decisions).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#inbox-group-decisions')).toBeVisible()
  await expect(exceptions).toHaveCount(0)
  await inbox.getByRole('button', { name: /^全部/ }).click()
  await expect(page).toHaveURL(`${base}/#/inbox`)
  await expect(exceptions).toBeVisible()
} finally {
  await browser.close()
}
