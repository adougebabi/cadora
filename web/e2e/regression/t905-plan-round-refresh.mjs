// cadora: T-905 C3
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()

async function paragraphTop(paragraph) {
  return paragraph.evaluate(element => element.getBoundingClientRect().top)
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
    await toggle(closed, '收起').click()
    await expect(body(closed).locator('p')).toHaveCount(0)
  }

  const paragraph = body(selected).locator('p').first()
  await expect(paragraph).toBeVisible()
  await paragraph.evaluate(async element => {
    await document.fonts.ready
    const main = element.closest('main')
    main.scrollBy({ top: element.getBoundingClientRect().top - window.innerHeight / 4, behavior: 'instant' })
  })
  await expect(paragraph).toBeInViewport({ ratio: 0.5 })
  const before = await paragraphTop(paragraph)
  expect(Math.abs(before - page.viewportSize().height / 4)).toBeLessThanOrEqual(8)
  const positions = [before]
  for (let reload = 1; reload <= 2; reload++) {
    await page.reload()
    await expect(section.locator('[data-plan-round="1"] h4')).toBeVisible({ timeout: 30_000 })
    await expect(page).toHaveURL(new RegExp(`#${entry}$`))
    await expect(toggle(selected, '收起')).toHaveAttribute('aria-expanded', 'true')
    await expect(paragraph).toBeInViewport({ ratio: 0.5 })
    await expect.poll(async () => Math.abs(await paragraphTop(paragraph) - before), {
      message: `第 ${reload} 次刷新后 v${selected} 首段与初始位置 ${before}px 的偏差`,
    }).toBeLessThanOrEqual(8)
    const after = await paragraphTop(paragraph)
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
  console.log(`${page.viewportSize().width}px #${entry} v${selected} 首段 top：${positions.join(' → ')} px`)
}

try {
  for (const [index, width] of [375, 390, 500, 768, 1280, 1440].entries()) {
    for (const entry of ['technical-plan', 'plan-feedback', 'plan-approve']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
      try {
        await checkRefresh(page, entry, index % 2 === 0 ? 2 : 1)
      } catch (error) {
        throw new Error(`${width}px #${entry} ${error.message}`, { cause: error })
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
