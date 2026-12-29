// cadora: T-833 C2
// 长决策卡（默认数据里的 D-745，以及更长的 inbox-decision-long 场景）：正文和选项说明超过一屏时，用滚轮能从头读到尾，
// 任何宽度都没有横向溢出，底部操作区一直可见。手机和平板在详情弹层内滚动，页面不动；PC 只有布局的 main 滚动（T-847）。
// CADORA_EVIDENCE_DIR 存在时，每个宽度保存顶部、中部、底部三张截图。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? evidenceDir + '/browser.cjs' : '../../../internal/space/browser.cjs')

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const shots = evidenceDir
const long = {
  name: 'long', url: '/#/inbox?mock-scenario=inbox-decision-long', card: '交付批次核对结果互相矛盾', screens: 2,
  landmarks: ['正文开头：', '第 1 批交付核对', '第 12 批交付核对', '涉及分支：', '完整记录：', '正文结尾：',
    '核对说明结尾：', '继续说明结尾：', '拆分说明结尾：', '尚未选择'],
}
const d745 = {
  name: 'D-745', url: '/#/inbox', card: '「T-745」反复出问题', screens: 1,
  landmarks: ['T-745 连续两次在详情加载完成前被判失败', '复盘：为什么反复失败', '复盘结尾：', '暂停说明结尾：', '继续说明结尾：', '尚未选择'],
}

// The reading area is what stays visible of the scroller between the sticky project bar and the actions.
const measure = page => page.evaluate(() => {
  const pane = document.querySelector('.inbox-decision-reading')
  const box = pane.getBoundingClientRect()
  const main = document.querySelector('main')
  const scroller = pane.closest('[role=dialog]') ? pane : main
  const top = Math.max(scroller.getBoundingClientRect().top, document.querySelector('.inbox-pane-head, .inbox-sheet header').getBoundingClientRect().bottom)
  const bottom = document.querySelector('.inbox-detail-actions').getBoundingClientRect().top
  const wide = [...pane.querySelectorAll('*')].filter(el => {
    const rect = el.getBoundingClientRect()
    return rect.width > 1 && (rect.right > box.right + 1 || rect.left < box.left - 1)
  }).map(el => `${el.tagName}.${el.className}`)
  return {
    top: scroller.scrollTop, max: scroller.scrollHeight - scroller.clientHeight, height: Math.round(bottom - top),
    content: pane.scrollHeight, area: { top, bottom },
    nested: scroller !== pane && pane.scrollHeight > pane.clientHeight + 1,
    overflowX: [document.scrollingElement, main, pane].map(el => Math.max(0, el.scrollWidth - el.clientWidth)),
    outerScroll: [document.scrollingElement.scrollTop, scroller === main ? 0 : main.scrollTop], wide,
  }
})

// The landmarks whose text is now fully inside the reading area.
const readable = (page, area, landmarks) => page.evaluate(({ texts, area }) => {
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
      if (rect.height > 0 && rect.top >= area.top - 1 && rect.bottom <= area.bottom + 1 && rect.left >= box.left - 1 && rect.right <= box.right + 1) found.push(text)
    }
  }
  return found
}, { texts: landmarks, area })

async function check(browser, scene, width, height) {
  const label = `${scene.name} ${width}`
  const page = await browser.newPage({ viewport: { width, height } })
  await page.goto(base + scene.url)
  const card = page.locator('.inbox-card').filter({ hasText: scene.card }).first()
  await card.waitFor({ timeout: 15000 })
  await card.locator('.inbox-card-select').click()
  const pane = page.locator('.inbox-decision-reading')
  await pane.getByText(scene.landmarks[0]).waitFor({ timeout: 15000 })
  const shot = name => shots && page.screenshot({ path: `${shots}/${scene.name}-${width}-${name}.png` })

  let state = await measure(page)
  assert.equal(state.top, 0, `${label}：打开时在开头`)
  assert.ok(state.content > state.height * scene.screens, `${label}：内容应超过 ${scene.screens} 屏，实际 ${state.content}px，阅读区高 ${state.height}px`)
  assert.equal(state.nested, false, `${label}：PC 详情里没有第二个纵向滚动区`)
  await shot('top')
  const outer = state.outerScroll
  const box = await pane.boundingBox()
  await page.mouse.move(box.x + box.width / 2, (state.area.top + state.area.bottom) / 2)
  const read = new Set(await readable(page, state.area, scene.landmarks))
  let middle = false
  for (let step = 0; step < 60; step++) {
    assert.deepEqual(state.overflowX, [0, 0, 0], `${label}：页面、主区域和详情区都没有横向溢出`)
    assert.deepEqual(state.wide, [], `${label}：没有元素超出详情区左右边界`)
    if (state.top >= state.max - 1) break
    const before = state.top
    await page.mouse.wheel(0, Math.floor(state.height / 2))
    await page.waitForFunction(top => {
      const pane = document.querySelector('.inbox-decision-reading')
      return (pane.closest('[role=dialog]') ? pane : document.querySelector('main')).scrollTop > top
    }, before, { timeout: 5000 })
    await page.waitForTimeout(150)
    state = await measure(page)
    for (const text of await readable(page, state.area, scene.landmarks)) read.add(text)
    if (!middle && state.top > state.max / 2) { middle = true; await shot('middle') }
  }
  assert.ok(state.top >= state.max - 1, `${label}：能滚到底（${state.top}/${state.max}）`)
  assert.deepEqual(scene.landmarks.filter(text => !read.has(text)), [], `${label}：每一段都能在详情区内读到`)
  assert.deepEqual(state.outerScroll, outer, `${label}：只有一个区域在滚动，页面不动`)
  const footer = await page.locator('.inbox-detail-actions').boundingBox()
  assert.ok(footer.y >= state.area.bottom - 1 && footer.y + footer.height <= height + 1, `${label}：操作区在阅读区下方且完整可见`)
  await shot('bottom')
  console.log(`${label}×${height}：区域高 ${state.height}px，内容共 ${state.content}px，已滚到底，横向溢出 0`)
  await page.close()
}

const browser = await launch()
try {
  const sizes = [[375, 812], [390, 844], [500, 844], [768, 1024], [1024, 768], [1280, 800], [1440, 900]]
  const runs = [d745, long].flatMap(scene => sizes.map(([width, height]) => [scene, width, height]))
  for (let index = 0; index < runs.length; index += 3) {
    await Promise.all(runs.slice(index, index + 3).map(run => check(browser, ...run)))
  }
  console.log('ok t833-inbox-decision-long')
} finally {
  await browser.close()
}
