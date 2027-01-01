// cadora: T-905 C3
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

async function paragraphTop(paragraph) {
  return paragraph.evaluate(element => element.getBoundingClientRect().top)
}

async function positionParagraph(paragraph, top) {
  await paragraph.evaluate(async (element, target) => {
    await document.fonts.ready
    const main = element.closest('main')
    main.scrollBy({ top: element.getBoundingClientRect().top - target, behavior: 'instant' })
  }, top)
  await expect(paragraph).toBeInViewport({ ratio: 0.5 })
  const actual = await paragraphTop(paragraph)
  expect(Math.abs(actual - top)).toBeLessThanOrEqual(8)
  return actual
}

async function expectPosition(paragraph, before, message) {
  await expect.poll(async () => Math.abs(await paragraphTop(paragraph) - before), { message }).toBeLessThanOrEqual(8)
  await expect(paragraph).toBeInViewport({ ratio: 0.5 })
  return paragraphTop(paragraph)
}

async function checkRefresh(page, entry, keep) {
  await page.goto(`${base}/#/p/cadora/task/T-60?mock-scenario=plan-detail-three-rounds#${entry}`)
  const section = page.locator('#technical-plan')
  const round = id => section.locator(`[data-plan-round="${id}"]`)
  const toggle = (id, action) => round(id).getByRole('button', { name: `${action} v${id} 正文` })
  const body = id => round(id).locator('[data-motion-fold]')
  const first = toggle(1, '查看')
  await expect(first).toBeVisible({ timeout: 30_000 })
  await first.click()
  await expect(body(1)).toContainText('摘录记录的存放位置等拍板')

  // The original two-round baseline can only open v1. Reach the reload assertion there too.
  const hasSecondFold = await toggle(2, '查看').isVisible()
  const selected = hasSecondFold ? keep : 1
  const closed = selected === 1 ? 2 : 1
  if (hasSecondFold) {
    await toggle(2, '查看').click()
    await expect(body(2)).toContainText('唯一索引保证幂等')
    await expect(toggle(1, '收起')).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle(2, '收起')).toHaveAttribute('aria-expanded', 'true')

    const firstParagraph = body(1).locator('p').first()
    const original = await positionParagraph(firstParagraph, 244)
    await expect(body(2).locator('p').first()).not.toBeInViewport()
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`#${entry}$`))
    await expect(toggle(1, '收起')).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 })
    await expect(toggle(2, '收起')).toHaveAttribute('aria-expanded', 'true')
    const restored = await expectPosition(firstParagraph, original, '双开刷新后仍在 v1 首段')
    console.log(`${page.viewportSize().width}px #${entry} 双开 v1、v2，刷新后 v1：${original} → ${restored} px`)

    await toggle(closed, '收起').click()
    await expect(body(closed).locator('p')).toHaveCount(0)
  }

  const paragraph = body(selected).locator('p').first()
  await expect(paragraph).toBeVisible()
  const { width, height } = page.viewportSize()
  const before = await positionParagraph(paragraph, height / 4)
  const positions = [before]
  for (let reload = 1; reload <= 2; reload++) {
    await page.reload()
    await expect(section.locator('[data-plan-round="1"] h4')).toBeVisible({ timeout: 30_000 })
    await expect(page).toHaveURL(new RegExp(`#${entry}$`))
    await expect(toggle(selected, '收起')).toHaveAttribute('aria-expanded', 'true')
    const after = await expectPosition(paragraph, before, `第 ${reload} 次刷新后 v${selected} 首段位置`)
    expect(Math.abs(after - positions.at(-1))).toBeLessThanOrEqual(8)
    positions.push(after)
    await expect(toggle(closed, '查看')).toHaveAttribute('aria-expanded', 'false')
  }

  await expect(section.locator('[data-plan-round] h4')).toHaveText([
    '第 1 轮 · 方案 v1',
    '第 2 轮 · 方案 v2',
    '第 3 轮 · 方案 v3',
  ])
  await expect(section.locator('#plan-方案')).toContainText('游标由摘录时间和记录 ID 组成，按这两个字段倒序翻页。')
  console.log(`${width}px #${entry} v${selected} 首段 top：${positions.join(' → ')} px`)

  const departure = await positionParagraph(paragraph, 171)
  await page.goto(`${base}/#/p/cadora/task/T-61?mock-scenario=plan-detail-three-rounds`)
  await expect(section.locator('#plan-方案')).toContainText('复用现有归档查询接口')
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`#${entry}$`))
  await expect(toggle(selected, '收起')).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle(closed, '查看')).toHaveAttribute('aria-expanded', 'false')
  const returned = await expectPosition(paragraph, departure, '从 T-61 返回后恢复原轮次首段位置')
  console.log(`${width}px #${entry} 往返任务：${departure} → ${returned} px`)

  if (selected === 2) {
    const paragraphs = body(2).locator('p')
    const middle = paragraphs.nth(Math.floor(await paragraphs.count() / 2))
    const middleText = await middle.innerText()
    const span = await paragraphs.evaluateAll(elements =>
      elements.at(-1).getBoundingClientRect().bottom - elements[0].getBoundingClientRect().top)
    expect(span, '第二轮正文超过两屏').toBeGreaterThan(2 * height)
    const midpoint = await positionParagraph(middle, height / 3)
    await expect(paragraph).not.toBeInViewport()
    await page.reload()
    await expect(toggle(2, '收起')).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 })
    await expect(middle).toHaveText(middleText)
    const restored = await expectPosition(middle, midpoint, '刷新后保持长文中段阅读位置')
    await expect(paragraph).not.toBeInViewport()
    console.log(`${width}px #${entry} 正文 ${span}px，中段：${midpoint} → ${restored} px`)
  }
}

try {
  // Tabs have independent session storage but share the browser's cached preview assets.
  const context = await browser.newContext({ serviceWorkers: 'block' })
  for (const [index, width] of [375, 390, 500, 768, 1280, 1440].entries()) {
    const entries = ['technical-plan', 'plan-feedback', 'plan-approve']
    const results = await Promise.allSettled(entries.map(async entry => {
      const page = await context.newPage()
      try {
        await page.setViewportSize({ width, height: 900 })
        await checkRefresh(page, entry, index % 2 === 0 ? 2 : 1)
      } catch (error) {
        throw new Error(`${width}px #${entry} ${error.message}`, { cause: error })
      } finally {
        await page.close()
      }
    }))
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
} finally {
  await browser.close()
}
