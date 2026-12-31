// cadora: T-905 C3
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

async function checkRefresh(width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  await page.goto(`${base}/#/p/cadora/task/T-60?mock-scenario=plan-detail-three-rounds`)

  const section = page.locator('#technical-plan')
  await expect(section, '直达方案详情').toBeVisible({ timeout: 30_000 })
  await expect(section.locator('[data-plan-round] h4'), '详情按顺序显示三轮方案').toHaveText([
    '第 1 轮 · 方案 v1',
    '第 2 轮 · 方案 v2',
    '第 3 轮 · 方案 v3',
  ])

  const first = section.locator('[data-plan-round="1"]')
  await first.getByRole('button', { name: '查看 v1 正文' }).click()
  await expect(first.locator('[data-motion-fold]').getByText('摘录记录的存放位置等拍板', { exact: false })).toBeVisible()
  await first.getByRole('button', { name: '收起 v1 正文' }).click()

  const second = section.locator('[data-plan-round="2"]')
  const secondBody = second.locator('[data-motion-fold]').getByText('唯一索引保证幂等', { exact: false })
  const thirdBody = section.locator('#plan-方案').getByText('游标由摘录时间和记录 ID 组成，按这两个字段倒序翻页。', { exact: true })
  await expect(thirdBody).toBeVisible()
  await second.getByRole('button', { name: '查看 v2 正文' }).click()
  await expect(secondBody, '刷新前已展开第二轮正文').toBeVisible()
  console.log(`${width}px 直达详情后可以查看三轮正文`)

  await page.reload()
  await expect(thirdBody, '刷新后方案数据已加载').toBeVisible({ timeout: 30_000 })
  await expect(secondBody, '刷新后第二轮正文仍展开').toBeVisible()
  await expect(secondBody, '刷新后停在第二轮正文').toBeInViewport()
  await expect(first.getByRole('button', { name: '查看 v1 正文' })).toHaveAttribute('aria-expanded', 'false')
  console.log(`${width}px 刷新后停在第二轮，第一轮保持收起`)
  await page.close()
}

try {
  for (const width of [390, 500, 768, 1280, 1440]) await checkRefresh(width)
} finally {
  await browser.close()
}
