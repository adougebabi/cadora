// cadora: T-645 C1 C2 C3
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

// With no preview URL, serve the mock build through Playwright like the layout tests.
const preview = process.argv[2] || process.env.BASE_URL_PREVIEW
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const screenshotDir = process.env.PLAN_CARD_SCREENSHOT_DIR
const browser = await chromium.launch()

async function expectInMessageArea(locator) {
  await expect.poll(async () => {
    await locator.evaluate(element => {
      const box = element.getBoundingClientRect()
      const scroller = element.closest('#group-chat-scroll').getBoundingClientRect()
      if (box.top < scroller.top || box.bottom > scroller.bottom) {
        element.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
    })
    return locator.evaluate(element => {
      const box = element.getBoundingClientRect()
      const scroller = element.closest('#group-chat-scroll').getBoundingClientRect()
      return box.top >= scroller.top && box.bottom <= scroller.bottom
    })
  }, { timeout: 10_000 }).toBe(true)
}

try {
  for (const width of [375, 1280]) {
    const height = width === 375 ? 812 : 960
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width === 375, serviceWorkers: 'block' })
    try {
      if (!preview) {
        await page.route(`${base}/**`, route => {
          const { pathname } = new URL(route.request().url())
          const file = pathname === '/' ? 'index.html' : pathname.slice(1)
          return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
        })
      }
      await page.goto(`${base}/#/p/cadora/group`)
      const message = page.locator('[data-message-id="cad-plan-ready"]')
      const card = message.locator('article')
      // Cadora Iris 逐题答复 (K 04): one question at a time, options as radios, then 预览答复.
      const section = card.getByRole('region', { name: '需要你确认', exact: true })
      await expect(section).toBeVisible({ timeout: 15_000 })
      await expectInMessageArea(section)
      for (const label of ['T-60', '方案文档']) {
        const headerItem = card.getByText(label, { exact: true })
        await expect(headerItem).toBeVisible()
        await expectInMessageArea(headerItem)
      }
      await expect(card.locator('header, div').filter({ hasText: /v2 · 待拍板/ }).first()).toBeVisible()
      // The saved answer to question 1 is folded above question 2; reopen it to walk both.
      await expect(section.getByText('2 / 2', { exact: true })).toBeVisible()
      await expect(section.getByText('1. 要，每页 50 条', { exact: true })).toBeVisible()
      await section.getByRole('button', { name: '修改第 1 题' }).click()
      for (const [index, [question, recommendation, alternative]] of [
        ['摘录册要不要分页？', '要，每页 50 条', '先不分页'],
        ['来源删除后，摘录如何处理？', '同时删除对应摘录', '保留摘录，标注来源已删除'],
      ].entries()) {
        await expect(section.getByText(`${index + 1} / 2`, { exact: true })).toBeVisible()
        await expect(section.getByText(`${index + 1}. ${question}`, { exact: true })).toBeVisible()
        const options = section.getByRole('radio')
        await expect(options).toHaveCount(3)
        const recommended = options.filter({ hasText: recommendation })
        const other = options.filter({ hasText: alternative })
        await expect(recommended.getByText('推荐', { exact: true })).toBeVisible()
        await expect(other.getByText('推荐', { exact: true })).toHaveCount(0)
        const recommendedBox = await recommended.boundingBox()
        const otherBox = await other.boundingBox()
        assert.ok(recommendedBox.y + recommendedBox.height <= otherBox.y, `${width}px: 每个候选项应单独占一行`)
        await recommended.click()
        if (index === 1) await section.getByRole('button', { name: '预览答复' }).click()
      }
      const answerPreview = card.getByRole('region', { name: '预览答复', exact: true })
      await expect(answerPreview.getByRole('listitem')).toHaveText(['要，每页 50 条', '同时删除对应摘录'])
      await expect(answerPreview.getByRole('button', { name: '发送答复' })).toBeVisible()
      await answerPreview.getByRole('button', { name: '返回修改' }).click()
      await expect(section).toBeVisible()

      const noQuestions = page.locator('[data-message-id="cad-plan-archive"] article')
      // Wait for the current plan's actions before checking that the loaded card has no question UI.
      await expect(noQuestions.getByRole('link', { name: '确认方案并开任务' })).toBeVisible()
      await expect(noQuestions.getByRole('region', { name: '需要你确认' })).toHaveCount(0)
      await expect(noQuestions.getByRole('textbox')).toHaveCount(0)

      // Answer by 「其他」 on question 1, keep the recommended option on question 2, preview and send.
      await expect(section.getByText('1 / 2', { exact: true })).toBeVisible()
      await section.getByRole('radio', { name: '其他' }).click()
      const input = section.getByRole('textbox', { name: '其他答复' })
      await input.fill('每页 30 条')
      await section.getByRole('button', { name: '下一题' }).click()
      await section.getByRole('button', { name: '预览答复' }).click()
      await expect(answerPreview.getByRole('listitem')).toHaveText(['每页 30 条', '同时删除对应摘录'])
      const send = answerPreview.getByRole('button', { name: '发送答复' })
      await send.scrollIntoViewIfNeeded()
      const bounds = await send.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, `${width}px: 发送答复应完整留在视口内`)
      assert.ok(await card.evaluate(el => {
        const box = el.getBoundingClientRect()
        const lane = el.closest('.chat-bot-content').getBoundingClientRect()
        return box.right <= lane.right + 1 && el.scrollWidth <= el.clientWidth && document.scrollingElement.scrollWidth <= window.innerWidth
      }), `${width}px: 方案卡应完整留在消息列内`)
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `plan-card-${width}.png`), timeout: 15_000 })
      if (width === 375) await send.tap({ timeout: 5_000 })
      else await send.click({ timeout: 5_000 })

      const receipt = card.getByRole('status').filter({ hasText: '已回答的问题' })
      await expect(receipt).toBeVisible()
      await expect(receipt.getByText('重写已派发，等待新版方案', { exact: true })).toBeVisible()
      await expect(receipt.getByText('每页 30 条', { exact: true })).toBeVisible()
      await expect(card.getByRole('textbox')).toHaveCount(0)
      await expect(page.getByText('请按答复完善方案', { exact: false })).toBeVisible()
      await expectInMessageArea(receipt)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
console.log('plan-card-questions: ok')
