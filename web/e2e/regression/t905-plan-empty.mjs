// cadora: T-905 C2
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(`${base}/#/p/cadora/group?tab=board`)
  const board = page.getByTestId('kanban-board')
  await expect(board.locator('.task-card').first()).toBeVisible({ timeout: 30_000 })
  const more = board.getByRole('button', { name: /查看其余 \d+ 项/ })
  if (await more.isVisible()) await more.click()
  const task = board.locator('.task-card[data-task-id="T-90501"]')
  await expect(task).toContainText('消息检索高亮方案')
  await task.getByRole('link', { name: '消息检索高亮方案' }).click()
  await expect(page).toHaveURL(/#\/p\/cadora\/task\/T-90501\b/)
  const plan = page.locator('#technical-plan')
  await expect(plan.getByRole('status')).toHaveText('排队等方案 bot 写首版')
  await expect(plan.locator('[data-plan-round], [data-plan-block], #plan-feedback, #plan-approve')).toHaveCount(0)
  await expect(plan).not.toContainText(/v\d+/)
  console.log('T-90501 从看板进入详情，显示等待首版，未显示轮次、正文或审批表单')
} finally {
  await browser.close()
}
