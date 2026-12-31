// cadora: T-897 C2
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(15_000)
  await page.goto(`${base}/#/p/cadora/task/T-89701?mock-scenario=plan-detail-rounds`)

  const section = page.locator('#technical-plan')
  await expect(section).toBeVisible({ timeout: 30_000 })

  const rounds = section.locator('[data-plan-round]')
  await expect(rounds).toHaveCount(2)

  const first = section.locator('[data-plan-round="1"]')
  const second = section.locator('[data-plan-round="2"]')
  await expect(first).toBeVisible()
  await expect(second).toBeVisible()

  await expect(first.locator('[data-plan-round-questions]')).toContainText('第一轮的疑问：记录存放在哪张表？')
  await first.getByRole('button', { name: '查看 v1 正文' }).click()
  await expect(first).toContainText('第一轮方案正文：暂定两种存储方案，待拍板后落库。')

  await expect(second.locator('[data-plan-round-questions]')).toContainText('第二轮的疑问：归档保留期设为多少天？')
  await expect(second.locator('[data-plan-round-notes]')).toContainText('对上一版的补充：已采纳单独建表，落在数据变更与迁移任务。')
  await expect(section).toContainText('第二轮重写后的正文：新增 plan_clips 表，并补充幂等写入说明。')

  await page.close()
} finally {
  await browser.close()
}
