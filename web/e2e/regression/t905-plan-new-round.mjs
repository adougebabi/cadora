// cadora: T-905 C3
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

async function checkNewRound(width, fromGroup) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  if (fromGroup) {
    await page.goto(`${base}/#/p/cadora/group?mock-scenario=plan-detail-three-rounds`)
    await page.locator('[data-message-id="cad-plan-ready"]').getByRole('link', { name: '最新方案' }).click()
  } else {
    await page.goto(`${base}/#/p/cadora/task/T-60?mock-scenario=plan-detail-three-rounds`)
  }
  const section = page.locator('#technical-plan')
  const rounds = section.locator('[data-plan-round]')
  const second = section.locator('[data-plan-round="2"]')
  const paragraph = second.locator('[data-motion-fold] p').first()
  await expect(section.locator('[data-plan-round="3"]')).toContainText('当前版本', { timeout: 30_000 })
  await second.getByRole('button', { name: '查看 v2 正文' }).click()
  await expect(paragraph).toContainText('唯一索引保证幂等')
  await paragraph.scrollIntoViewIfNeeded()
  await expect(paragraph).toBeInViewport()
  const original = await paragraph.innerText()

  await section.locator('#plan-feedback').fill('请补充切换筛选条件后的翻页行为。')
  await section.getByRole('button', { name: '退回修改' }).click()
  await expect(section.locator('#plan-rewriting')).toContainText('等待新版 v4')
  await expect(rounds).toHaveCount(3)
  // Read v2 while the rewrite is queued. Visiting group chat delivers the new round.
  await paragraph.evaluate(element => {
    element.closest('main').scrollBy({ top: element.getBoundingClientRect().top - 210, behavior: 'instant' })
  })
  await expect(paragraph).toBeInViewport({ ratio: 0.5 })
  const top = () => paragraph.evaluate(element => element.getBoundingClientRect().top)
  const before = await top()
  expect(Math.abs(before - 210)).toBeLessThanOrEqual(8)

  if (fromGroup) await page.goBack()
  else await page.goto(`${base}/#/p/cadora/group`)
  const card = page.locator('[data-message-id="cad-plan-ready-4"]')
  await expect(card.locator('[data-plan-state]')).toContainText('v4', { timeout: 15_000 })
  await card.getByTitle('查看完整方案文档').click()
  await expect(section.locator('[data-plan-round="4"]')).toContainText('当前版本')
  await expect(rounds.locator('h4')).toHaveText([
    '第 1 轮 · 方案 v1', '第 2 轮 · 方案 v2', '第 3 轮 · 方案 v3', '第 4 轮 · 方案 v4',
  ])
  await expect(section.locator('[data-plan-round="4"] [data-plan-round-notes]')).toContainText('请补充切换筛选条件后的翻页行为。')
  await expect(section.locator('#plan-方案')).toContainText('切换筛选条件后清空游标')
  await expect(second.getByRole('button', { name: '收起 v2 正文' })).toHaveAttribute('aria-expanded', 'true')
  await expect(paragraph).toHaveText(original, { useInnerText: true })
  await expect.poll(async () => Math.abs(await top() - before)).toBeLessThanOrEqual(8)
  await expect(paragraph).toBeInViewport({ ratio: 0.5 })
  console.log(`${width}px ${fromGroup ? '群聊进入' : '直达详情'}，生成 v4 后 v2 首段 top：${before} → ${await top()} px`)
  await page.close()
}

try {
  for (const width of [375, 1280]) {
    await checkNewRound(width, false)
    await checkNewRound(width, true)
  }
} finally {
  await browser.close()
}
