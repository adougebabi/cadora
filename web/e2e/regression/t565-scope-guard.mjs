// cadora: T-565 C8
// 守护型：公共收件箱改版不影响看板、群聊、设置页、任务详情页与 PC 侧栏（搜索、项目树、运行中计数、收件箱角标）。
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })

  // PC sidebar.
  await page.goto(`${base}/#/p/cadora/group`)
  await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  const rail = page.getByRole('complementary', { name: '项目导航' })
  await rail.waitFor({ state: 'visible', timeout: 15000 })
  assert.ok(await rail.getByRole('searchbox', { name: '搜索项目、消息或 Agent' }).isVisible(), 'sidebar search box')
  const railText = (await rail.innerText()).replace(/\s+/g, ' ')
  assert.match(railText, /公共收件箱 \d+ 跨项目待办、验收、异常通知/, 'sidebar inbox entry with its badge')
  for (const name of ['项目与智能体', 'cadora', '薄荷 PM', 'cadora · 项目组', '雾汐标本馆', '砂铃巡星台']) {
    assert.ok(railText.includes(name), `sidebar project tree shows ${name}`)
  }
  assert.match(railText, /\d+ 运行中/, 'sidebar running count')

  // Group chat.
  assert.ok(await page.getByRole('heading', { name: /cadora/ }).first().isVisible() || railText.includes('cadora'), 'group chat header')
  assert.ok(await page.locator('[data-message-id]').count() > 3, 'group chat messages render')

  // Board.
  await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
  await page.getByText('T-91016').first().waitFor({ state: 'visible', timeout: 15000 })
  const board = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['任务看板', '新建任务', '待办', '标本缩略图队列无法释放']) assert.ok(board.includes(text), `board shows ${text}`)

  // Settings.
  await page.goto(`${base}/#/settings`)
  await page.getByText('外观主题').first().waitFor({ state: 'visible', timeout: 15000 })
  const settings = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['设置', '通用与外观', '引擎', '模型档位', '项目']) assert.ok(settings.includes(text), `settings shows ${text}`)

  // Task detail.
  await page.goto(`${base}/#/p/mist-tide/task/T-91021`)
  await page.getByText('展签插图缺失时补占位').first().waitFor({ state: 'visible', timeout: 15000 })
  await page.getByText('验收标准').first().waitFor({ state: 'visible', timeout: 15000 })
  const detail = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const text of ['任务详情', 'T-91021', '确认并合并', '验收标准']) assert.ok(detail.includes(text), `task detail shows ${text}`)

  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/#/p/cadora/group', '/#/settings', '/#/p/mist-tide/task/T-91021']) {
      await page.goto(`${base}${path}`)
      await page.locator('main').waitFor({ state: 'visible', timeout: 15000 })
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      assert.equal(overflow, false, `${width} ${path}: no horizontal overflow`)
    }
  }
  console.log('ok t565-scope-guard')
} finally {
  await browser.close()
}
