// cadora: T-833 C2
// 长决策卡：正文和选项说明超过一屏时，用滚轮在详情区内能从头读到尾；页面本身不滚动，任何宽度都没有横向溢出，
// 底部操作区一直可见。CADORA_EVIDENCE_DIR 存在时，每个宽度保存顶部、中部、底部三张截图。
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const shots = process.env.CADORA_EVIDENCE_DIR
const landmarks = ['正文开头：', '第 1 批交付核对', '第 12 批交付核对', '涉及分支：', '完整记录：', '正文结尾：',
  '核对说明结尾：', '继续说明结尾：', '拆分说明结尾：', '尚未选择']

const measure = page => page.evaluate(() => {
  const pane = document.querySelector('.inbox-decision-reading')
  const box = pane.getBoundingClientRect()
  const main = document.querySelector('main')
  const wide = [...pane.querySelectorAll('*')].filter(el => {
    const rect = el.getBoundingClientRect()
    return rect.width > 1 && (rect.right > box.right + 1 || rect.left < box.left - 1)
  }).map(el => `${el.tagName}.${el.className}`)
  return {
    top: pane.scrollTop, max: pane.scrollHeight - pane.clientHeight, height: pane.clientHeight,
    overflowX: [document.scrollingElement, main, pane].map(el => Math.max(0, el.scrollWidth - el.clientWidth)),
    outerScroll: [document.scrollingElement.scrollTop, main.scrollTop], wide,
  }
})

// The landmarks whose text is now fully inside the reading area.
const readable = page => page.evaluate(texts => {
  const pane = document.querySelector('.inbox-decision-reading')
  const box = pane.getBoundingClientRect()
  const found = []
  const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const text of texts) {
      const at = node.data.indexOf(text)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + text.length)
      const rect = range.getBoundingClientRect()
      if (rect.height > 0 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 && rect.left >= box.left - 1 && rect.right <= box.right + 1) found.push(text)
    }
  }
  return found
}, landmarks)

async function check(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.goto(`${base}/#/inbox?mock-scenario=inbox-decision-long`)
  const card = page.locator('.inbox-card').filter({ hasText: '交付批次核对结果互相矛盾' }).first()
  await card.waitFor({ timeout: 15000 })
  await card.locator('.inbox-card-select').click()
  const pane = page.locator('.inbox-decision-reading')
  await pane.getByText('正文开头：').waitFor({ timeout: 15000 })
  const shot = name => shots && page.screenshot({ path: `${shots}/long-${width}-${name}.png` })

  let state = await measure(page)
  assert.equal(state.top, 0, `${width}：打开时在开头`)
  assert.ok(state.max > state.height, `${width}：内容应超过两屏，实际可滚动 ${state.max}px，区域高 ${state.height}px`)
  await shot('top')
  const outer = state.outerScroll
  const box = await pane.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const read = new Set(await readable(page))
  let middle = false
  for (let step = 0; step < 60; step++) {
    assert.deepEqual(state.overflowX, [0, 0, 0], `${width}：页面、主区域和详情区都没有横向溢出`)
    assert.deepEqual(state.wide, [], `${width}：没有元素超出详情区左右边界`)
    if (state.top >= state.max - 1) break
    const before = state.top
    await page.mouse.wheel(0, Math.floor(state.height / 2))
    await page.waitForFunction(top => document.querySelector('.inbox-decision-reading').scrollTop > top, before, { timeout: 5000 })
    await page.waitForTimeout(150)
    state = await measure(page)
    for (const text of await readable(page)) read.add(text)
    if (!middle && state.top > state.max / 2) { middle = true; await shot('middle') }
  }
  assert.ok(state.top >= state.max - 1, `${width}：能滚到底（${state.top}/${state.max}）`)
  assert.deepEqual(landmarks.filter(text => !read.has(text)), [], `${width}：每一段都能在详情区内读到`)
  assert.deepEqual(state.outerScroll, outer, `${width}：只有详情区滚动，页面不动`)
  const footer = await page.locator('.inbox-detail-actions').boundingBox()
  assert.ok(footer.y >= box.y + box.height - 1 && footer.y + footer.height <= height + 1, `${width}：操作区在阅读区下方且完整可见`)
  await shot('bottom')
  console.log(`${width}×${height}：区域高 ${state.height}px，内容共 ${state.max + state.height}px，已滚到底，横向溢出 0`)
  await page.close()
}

const browser = await chromium.launch()
try {
  const sizes = [[375, 812], [390, 844], [500, 844], [768, 1024], [1024, 768], [1280, 800], [1440, 900]]
  for (let index = 0; index < sizes.length; index += 3) {
    await Promise.all(sizes.slice(index, index + 3).map(([width, height]) => check(browser, width, height)))
  }
  console.log('ok t833-inbox-decision-long')
} finally {
  await browser.close()
}
