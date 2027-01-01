// cadora: T-982 C6
// Board → plan detail of T-60 (a plan on its second version) → reload: both rounds stay, each with its own text.
// The second round's rewritten body is looked up inside that round only, and the page is really scrolled to it.
import { expect as baseExpect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const expect = baseExpect.configure({ timeout: 15_000 })
const base = previewUrl()
const firstBody = '摘录记录的存放位置等拍板：单独建表，或在 messages 表加 starred 字段。'
const secondBody = '新表 cue_clips(user, message_id, created)，(user, message_id) 唯一索引保证幂等。'

const scrollTop = page => page.locator('main').evaluate(main => main.scrollTop)

async function checkRounds(page, label) {
  const section = page.locator('#technical-plan')
  await expect(section, `${label}：应显示方案`).toBeVisible({ timeout: 30_000 })
  const rounds = section.locator('[data-plan-round]')
  await expect(rounds, `${label}：应有两轮`).toHaveCount(2)
  expect(await rounds.evaluateAll(items => items.map(item => item.dataset.planRound)), `${label}：轮次顺序`).toEqual(['1', '2'])
  const first = section.locator('[data-plan-round="1"]')
  const second = section.locator('[data-plan-round="2"]')

  // First round: its question, and its body once unfolded.
  await expect(first.locator('[data-plan-round-questions]')).toContainText('摘录记录放在哪张表')
  await first.getByRole('button', { name: '查看 v1 正文' }).click()
  await expect(first.getByText(firstBody), `${label}：第一轮正文`).toBeVisible()

  // Second round: its questions, its note on the round before, and the body it rewrote.
  await expect(second.locator('[data-plan-round-questions]')).toContainText('来源删除后，摘录如何处理？')
  await expect(second.locator('[data-plan-round-notes]')).toContainText('已采纳，落在：数据变更：新建 cue_clips 表')
  const rewritten = second.locator('[data-plan-round-changes] ins').filter({ hasText: secondBody })
  await expect(rewritten, `${label}：第二轮区域内应有重写后的正文`).toHaveCount(1)
  // Checked with the first round unfolded, so its whole body is on the page.
  await expect(first, `${label}：第一轮区域不应出现第二轮正文`).not.toContainText(secondBody)
  return rewritten
}

// Scrolls with the wheel, as a person does, until the target is on screen.
async function scrollTo(page, target, label) {
  await page.locator('main').evaluate(main => main.scrollTo({ top: 0, behavior: 'instant' }))
  await expect.poll(() => scrollTop(page), { message: `${label}：滚动前应在顶部` }).toBe(0)
  await expect(target, `${label}：滚动前第二轮正文应在屏幕外，否则测不出滚动`).not.toBeInViewport()
  const { width, height } = page.viewportSize()
  await page.mouse.move(width * 0.6, height / 2)
  await expect(async () => {
    const before = await scrollTop(page)
    const box = await target.boundingBox()
    await page.mouse.wheel(0, Math.round(box.y + box.height / 2 - height / 2))
    await expect.poll(() => scrollTop(page), { timeout: 1000 }).not.toBe(before)
    await expect(target).toBeInViewport({ timeout: 1000 })
  }, `${label}：滚轮应把第二轮正文滚进屏幕`).toPass({ timeout: 15_000 })
  expect(await scrollTop(page), `${label}：页面应实际向下滚动`).toBeGreaterThan(0)
}

const browser = await launchBrowser()
try {
  for (const [width, height] of [[375, 812], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(15_000)
    await page.goto(`${base}/#/p/cadora/group?tab=board`)
    const card = page.locator('.task-card[data-task-id="T-60"]')
    await expect(card, `${width}px：看板上应有方案任务`).toBeVisible({ timeout: 30_000 })
    await card.getByRole('link', { name: '消息摘录后端技术方案' }).click()
    await expect(page).toHaveURL(/#\/p\/cadora\/task\/T-60/)
    await scrollTo(page, await checkRounds(page, `${width}px 从看板进入`), `${width}px 从看板进入`)

    await page.reload()
    await expect(page).toHaveURL(/#\/p\/cadora\/task\/T-60/)
    await scrollTo(page, await checkRounds(page, `${width}px 刷新后`), `${width}px 刷新后`)
    await page.close()
    console.log(`通过 ${width}px`)
  }
} finally {
  await browser.close()
}
