// cadora: T-897 C2
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()
const position = page => page.locator('main').evaluate(main => ({ top: main.scrollTop, max: main.scrollHeight - main.clientHeight }))

async function checkRounds(page, width) {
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

  const p = await position(page)
  if (p.max <= 0) throw new Error(`${width}px 内容不可滚动 (max=${p.max})`)
}

try {
  for (const [width, height] of [[375, 812], [768, 1024], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(15_000)

    await page.goto(`${base}/#/p/cadora/group?tab=board&mock-scenario=plan-detail-rounds`)
    const card = page.locator('.task-card').filter({ hasText: 'T-89701' })
    await expect(card).toBeVisible({ timeout: 30_000 })
    await card.click()

    await expect(page).toHaveURL(/mock-scenario=plan-detail-rounds/)
    await checkRounds(page, width)

    await page.reload()
    await checkRounds(page, width)
    await page.close()
  }
} finally {
  await browser.close()
}
