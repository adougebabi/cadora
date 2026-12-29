// cadora: T-849 C1 C2 C3 C4 C5 C6 C7
// cadora-routes: /p/cadora/pm /p/cadora/group
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { expect as playwrightExpect } from '@playwright/test'

const base = process.argv[2]?.replace(/\/$/, '')
assert(base, '用法：node web/e2e/regression/t849-quote-toolbar.mjs <预览地址>')
const launch = createRequire(import.meta.url)(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')
const browser = await launch()
const expect = playwrightExpect.configure({ timeout: 10_000 })
const actions = ['引用', '复制', '转任务']
const box = locator => locator.boundingBox()
const bottom = rect => rect.y + rect.height
const right = rect => rect.x + rect.width

async function open(page, channel, scenario = '') {
  await page.goto(`${base}/#/p/cadora/${channel}${scenario}`)
  await expect(page.getByRole('log')).toBeVisible()
  await expect(page.getByTestId('composer-frame')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

async function ready(page, id, selector, text) {
  const source = page.locator(`[data-quote-source="${id}"]`)
  const bubble = source.locator(selector)
  try {
    await expect(bubble, `等待消息 ${id} 内容 ${text}`).toContainText(text)
    await expect(bubble).toBeVisible()
  } catch (error) {
    const rows = await page.locator('[data-message-id]').evaluateAll(items => items.map(item => item.dataset.messageId))
    throw new Error(`场景未就绪：${page.url()}，已渲染消息：${rows.join(', ')}`, { cause: error })
  }
  return { bubble, toolbar: source.locator('[data-quote-toolbar]') }
}

async function checkPlacement({ bubble, toolbar }, side, label) {
  await expect(toolbar).toHaveCSS('opacity', '1')
  await expect(toolbar).toHaveCSS('position', 'absolute')
  const [content, bar] = await Promise.all([box(bubble), box(toolbar)])
  const dy = bar.y - bottom(content)
  const dx = side === 'left' ? bar.x - content.x : right(bar) - right(content)
  assert(dy >= -1 && dy <= 1 && Math.abs(dx) <= 2, `${label}：操作条距气泡底边 ${dy}px，${side} 边偏差 ${dx}px`)
  return { content, bar }
}

async function checkButtons(toolbar) {
  await expect(toolbar.getByRole('button')).toHaveCount(3)
  for (const name of actions) {
    const button = toolbar.getByRole('button', { name, exact: true })
    const hit = await button.evaluate(el => {
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect()
      const x = (left + right) / 2
      const y = (top + bottom) / 2
      return width >= 32 && height >= 32 && [
        [x, y], [left + 1, y], [right - 1, y], [x, top + 1], [x, bottom - 1],
      ].every(([px, py]) => el.contains(document.elementFromPoint(px, py)))
    })
    assert(hit, `「${name}」按钮裁切或被遮挡`)
  }
}

async function moveToButton(page, message, name) {
  await message.bubble.hover()
  await expect(message.toolbar).toHaveCSS('opacity', '1')
  const button = message.toolbar.getByRole('button', { name, exact: true })
  const [content, target] = await Promise.all([box(message.bubble), box(button)])
  const x = target.x + target.width / 2
  assert(x > content.x && x < right(content), '按钮中心应在本场景的气泡宽度内')
  await page.mouse.move(x, bottom(content) - 2)
  const y = target.y + target.height / 2
  await page.mouse.move(x, y, { steps: Math.ceil(y - bottom(content) + 2) })
  await expect(message.toolbar).toHaveCSS('opacity', '1')
  const hit = await button.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), { x, y })
  assert(hit, `从气泡连续移动后无法命中「${name}」`)
  await page.mouse.click(x, y)
}

const desktop = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  reducedMotion: 'reduce',
  permissions: ['clipboard-read', 'clipboard-write'],
  serviceWorkers: 'block',
})
const page = await desktop.newPage()

try {
  await open(page, 'pm', '?mock-scenario=quote-toolbar')
  const card = await ready(page, 'cad-p-card', '[data-decision-card="D-50"]', '已选择：连接备用节点')
  await card.bubble.hover()
  await checkPlacement(card, 'left', 'C1 私聊已选择的决策卡')

  const pmText = await ready(page, 'cad-p4', '[data-quote-content]', '我会盯着')
  await pmText.bubble.hover()
  await checkPlacement(pmText, 'left', '私聊文字消息')

  const own = await ready(page, 't849-pm-short', '[data-slot="message-bubble"]', '好')
  const tail = page.locator('.quote-log > li:last-of-type')
  await expect(tail).toHaveAttribute('data-message-id', 't849-pm-short')
  // Reach the list's scroll limit before hovering. Button checks use hit-testing without auto-scrolling.
  const scroll = await tail.evaluateHandle(row => {
    for (let parent = row.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'auto' && parent.scrollHeight > parent.clientHeight) return parent
    }
    throw new Error('私聊末条场景需要一个可滚动的消息列表')
  })
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
  const ownBefore = await box(own.bubble)
  await page.mouse.move(ownBefore.x + ownBefore.width / 2, ownBefore.y + ownBefore.height / 2)
  const { content, bar } = await checkPlacement(own, 'right', 'C3 私聊单字消息')
  assert(content.width < bar.width, '单字消息场景的气泡应比操作条更窄')
  await checkButtons(own.toolbar)
  const clip = await scroll.evaluate(el => {
    const { top } = el.getBoundingClientRect()
    return { bottom: top + el.clientTop + el.clientHeight, remaining: el.scrollHeight - el.clientHeight - el.scrollTop }
  })
  const composer = await box(page.getByTestId('composer-frame'))
  assert(clip.remaining <= 1 && bottom(bar) <= Math.min(clip.bottom, composer.y), `C6 末条操作条被裁切或未滚到底：${JSON.stringify({ bar, clip, composer })}`)

  await open(page, 'group')
  const groupText = await ready(page, 'cad-plan-note', '[data-bot-bubble]', '我按反馈')
  await groupText.bubble.scrollIntoViewIfNeeded()
  const nearby = () => groupText.bubble.evaluate(el => {
    const row = el.closest('li')
    return [row.previousElementSibling, row, row.nextElementSibling].map(item => {
      const { top, height } = item.getBoundingClientRect()
      return { top, height }
    })
  })
  await expect(groupText.toolbar).toHaveCSS('opacity', '0')
  const before = await nearby()
  await groupText.bubble.hover()
  await checkPlacement(groupText, 'left', 'C2 群聊 bot 文字消息')
  assert.deepEqual(await nearby(), before, 'C4 显示时相邻消息位置变化')
  await page.mouse.move(0, 0)
  await expect(groupText.toolbar).toHaveCSS('opacity', '0')
  assert.deepEqual(await nearby(), before, 'C4 隐藏时相邻消息位置变化')

  await groupText.bubble.hover()
  await expect(groupText.toolbar).toHaveCSS('opacity', '1')
  await checkButtons(groupText.toolbar)
  await moveToButton(page, groupText, '引用')
  await expect(page.getByTestId('composer-quote')).toContainText('我按反馈')
  await page.getByRole('button', { name: '取消引用' }).click()

  await moveToButton(page, groupText, '复制')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('我按反馈')

  await moveToButton(page, groupText, '转任务')
  await expect(page.getByRole('dialog', { name: '新建任务' })).toBeVisible()
  await expect(page.locator('#task-brief')).toHaveValue(/我按反馈/)

  const phone = await browser.newPage({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  })
  await open(phone, 'pm')
  const mobile = await ready(phone, 'cad-p4', '[data-quote-content]', '我会盯着')
  await mobile.bubble.scrollIntoViewIfNeeded()
  await expect(mobile.toolbar).toHaveCSS('display', 'none')
  const rect = await box(mobile.bubble)
  const x = Math.round(rect.x + 10)
  const y = Math.round(rect.y + rect.height / 2)
  const cdp = await phone.context().newCDPSession(phone)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (const dx of [12, 28, 48, 72]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(phone.getByTestId('composer-quote')).toContainText('我会盯着')
  await expect(mobile.toolbar).toHaveCSS('display', 'none')
  console.log('T-849 C1–C7 通过')
} finally {
  await browser.close()
}
