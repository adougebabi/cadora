// cadora: T-892 C1
// cadora: T-892 C2
// Opens #/p/cadora/pm and #/p/cadora/task/T-60 (a plan on its second version).
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const failures = []
const position = page => page.locator('main').evaluate(main => ({ top: main.scrollTop, max: main.scrollHeight - main.clientHeight }))

async function check(name, run) {
  try {
    await run()
    console.log(`通过 ${name}`)
  } catch (error) {
    failures.push(`${name}：${error.message}`)
  }
}

// The PM chat stays at its newest message, so <main> is scrolled to its end when the task is opened from it.
async function openFromChat(page) {
  await page.goto(`${base}/#/p/cadora/pm`)
  const card = page.locator('[data-message-id="cad-pm-plan-current"]')
  await expect(card.locator('[data-plan-state]')).toContainText('v2', { timeout: 30_000 })
  await expect.poll(async () => { const p = await position(page); return p.max > 0 && p.max - p.top <= 24 }, { message: '前置条件：私聊停在底部', timeout: 15_000 }).toBe(true)
  await card.getByRole('button', { name: /T-60/ }).click()
  await expect(page.locator('#technical-plan')).toBeVisible({ timeout: 15_000 })
}

async function scrollsOnFirstEntry(page, label) {
  await openFromChat(page)
  const entry = await position(page)
  if (entry.max < 200) throw new Error(`${label} 内容不足一屏，测不出滚动（可滚 ${entry.max}px）`)
  if (entry.top > 1) throw new Error(`${label} 首次进入停在 ${entry.top}/${entry.max}px，没有从顶部开始，往下滚不动`)
  const { width, height } = page.viewportSize()
  await page.mouse.move(width * 0.6, height / 2)
  await page.mouse.wheel(0, 300)
  await expect.poll(async () => (await position(page)).top, { message: `${label} 首次进入后向下滚动无效` }).toBeGreaterThan(200)
  await page.mouse.wheel(0, 20_000)
  await expect.poll(async () => { const p = await position(page); return p.max - p.top }, { message: `${label} 滚不到页底` }).toBeLessThanOrEqual(1)
}

async function showsEveryRound(page) {
  const section = page.locator('#technical-plan')
  const wait = { timeout: 5_000 }
  await expect(section).toBeVisible({ timeout: 30_000 })
  const first = section.locator('[data-plan-round="1"]')
  const second = section.locator('[data-plan-round="2"]')
  await expect(second, '详情页取不到第二轮反馈').toBeVisible(wait)
  await expect(section.locator('[data-plan-round]')).toHaveCount(2)

  await expect(first.locator('[data-plan-round-questions]')).toContainText('摘录记录放在哪张表')
  await expect(second.locator('[data-plan-round-questions]')).toContainText('来源删除后，摘录如何处理？')
  await expect(second.locator('[data-plan-round-questions]')).not.toContainText('摘录记录放在哪张表')

  const notes = second.locator('[data-plan-round-notes]')
  await expect(notes).toContainText('单独建表，不动 messages')
  await expect(notes).toContainText('已采纳，落在：数据变更：新建 cue_clips 表')

  const changes = second.locator('[data-plan-round-changes]')
  await expect(changes.locator('del').filter({ hasText: '摘录记录的存放位置等拍板' })).toHaveCount(1)
  await expect(changes.locator('ins').filter({ hasText: '新表 cue_clips(user, message_id, created)' })).toHaveCount(1)
  await expect(changes, '没有改动的行不应列出').not.toContainText('复用现有会话鉴权')

  await first.getByRole('button', { name: '查看 v1 正文' }).click()
  await expect(first).toContainText('复用现有会话鉴权')
  // The current version's full text and its reply form stay where they were.
  await expect(section.getByRole('heading', { name: '方案', exact: true })).toBeVisible()
  await expect(section.getByRole('button', { name: '退回修改' })).toBeVisible()
}

const browser = await launchBrowser()
try {
  await Promise.all([[375, 812], [1280, 800]].map(async ([width, height]) => {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(15_000)
    await check(`C2 ${width}px 首次进入即可滚动`, () => scrollsOnFirstEntry(page, `${width}px`))
    await page.goto(`${base}/#/p/cadora/task/T-60`)
    await check(`C1 ${width}px 按轮次列出反馈`, () => showsEveryRound(page))
    await page.close()
  }))
} finally {
  await browser.close()
}
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
