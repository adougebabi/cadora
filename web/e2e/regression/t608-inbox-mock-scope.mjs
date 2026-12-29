// cadora: T-608 C5
// 守护型：补齐收件箱 mock 数据后，看板、群聊、任务详情、设置、空间页的演示数据内容与结构保持不变。
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })

  // 群聊
  await page.goto(`${base}/#/p/cadora/group`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  assert.ok(await page.locator('[data-message-id]').count() > 3, 'group chat renders demo messages')

  // 看板
  await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
  await page.getByText('T-91016').first().waitFor({ state: 'visible', timeout: 15000 })
  const board = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['任务看板', '新建任务', '待办', '标本缩略图队列无法释放']) {
    assert.ok(board.includes(text), `board shows ${text}`)
  }

  // 任务详情
  await page.goto(`${base}/#/p/mist-tide/task/T-91021`)
  await page.getByText('展签插图缺失时补占位').first().waitFor({ state: 'visible', timeout: 15000 })
  const detail = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['任务详情', 'T-91021', '确认并合并', '验收标准']) {
    assert.ok(detail.includes(text), `task detail shows ${text}`)
  }

  // 设置
  await page.goto(`${base}/#/settings`)
  await page.getByText('外观主题').first().waitFor({ state: 'visible', timeout: 15000 })
  const settings = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['设置', '通用与外观', '引擎', '模型档位', '项目']) {
    assert.ok(settings.includes(text), `settings shows ${text}`)
  }

  // 空间
  await page.goto(`${base}/#/spaces`)
  await page.getByText('琥珀演示节点').first().waitFor({ state: 'visible', timeout: 15000 })
  const spaces = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['空间', '琥珀演示节点', '灰岩演示节点']) {
    assert.ok(spaces.includes(text), `spaces shows ${text}`)
  }

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/#/p/cadora/group', '/#/p/mist-tide/group?tab=board', '/#/p/mist-tide/task/T-91021', '/#/settings', '/#/spaces']) {
      await page.goto(`${base}${path}`)
      await page.locator('main').waitFor({ state: 'visible', timeout: 15000 })
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      assert.equal(overflow, false, `${width} ${path}: no horizontal overflow`)
    }
  }
  console.log('ok t608-inbox-mock-scope')
} finally {
  await browser.close()
}
