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
      const section = card.getByRole('region', { name: '待拍板问题', exact: true })
      await expect(section).toBeVisible({ timeout: 15_000 })
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      await expectInMessageArea(card)
      for (const label of ['T-60', '待拍板', '方案文档']) {
        const headerItem = card.getByText(label, { exact: true })
        await expect(headerItem).toBeVisible()
        await expectInMessageArea(headerItem)
      }
      const questions = section.locator('ol > li')
      await expect(questions).toHaveCount(2)
      for (const [index, [question, recommendation, alternative]] of [
        ['摘录册要不要分页？', '要，每页 50 条', '先不分页'],
        ['来源删除后，摘录如何处理？', '同时删除对应摘录', '保留摘录，标注来源已删除'],
      ].entries()) {
        const row = questions.nth(index)
        await expect(row.getByText(question, { exact: true })).toBeVisible()
        const options = row.getByRole('listitem')
        await expect(options).toHaveCount(2)
        const recommended = options.filter({ hasText: recommendation })
        const other = options.filter({ hasText: alternative })
        await expect(recommended).toBeVisible()
        await expect(recommended.getByText('推荐', { exact: true })).toBeVisible()
        await expect(recommended.locator('svg.lucide-check')).toBeVisible()
        await expect(other).toBeVisible()
        await expect(other.getByText('推荐', { exact: true })).toHaveCount(0)
        const recommendedBox = await recommended.boundingBox()
        const otherBox = await other.boundingBox()
        assert.ok(recommendedBox.y + recommendedBox.height <= otherBox.y,
          `${width}px: 每个候选项应单独占一行`)
      }

      const noQuestions = page.locator('[data-message-id="cad-plan-archive"] article')
      // Wait for the current plan's actions before checking that the loaded card has no question UI.
      await expect(noQuestions.getByRole('link', { name: '确认方案并开任务' })).toBeVisible()
      await expect(noQuestions.getByRole('region', { name: '待拍板问题' })).toHaveCount(0)
      await expect(noQuestions.getByRole('textbox')).toHaveCount(0)
      await expect(noQuestions.getByRole('button', { name: '按这个重写' })).toHaveCount(0)

      const input = section.getByRole('textbox', { name: '回答待拍板问题' })
      const footer = card.locator('[data-plan-actions]')
      const returnLink = section.getByRole('link', { name: '退回修改', exact: true })
      const rewrite = footer.getByRole('button', { name: '按这个重写' })
      const approve = footer.getByRole('link', { name: '确认方案并开任务' })
      await expect(returnLink).toBeVisible()
      await expect(returnLink).toHaveAttribute('href', /#plan-feedback$/)
      await expect(footer.getByRole('link', { name: '退回修改' })).toHaveCount(0)
      await expect(section.getByRole('button', { name: '按这个重写' })).toHaveCount(0)
      await expect(noQuestions.locator('[data-plan-actions]').getByRole('link', { name: '退回修改' })).toBeVisible()
      await expect(footer.getByRole('link', { name: '按答复完善方案' })).toBeVisible()
      await expect(approve).toHaveCount(0)
      if (screenshotDir) {
        await message.evaluate(el => el.scrollIntoView({ block: 'nearest', behavior: 'instant' }))
        await expectInMessageArea(card)
        await page.screenshot({ path: join(screenshotDir, `plan-card-${width}.png`), timeout: 15_000 })
      }

      const answer = '1. 每页 30 条。\n  2. 保留摘录并标注来源已删除。'
      await input.fill(answer, { timeout: 5_000 })
      await expect(input).toHaveValue(answer)
      await expect(rewrite).toBeEnabled()
      await rewrite.scrollIntoViewIfNeeded()
      const bounds = await rewrite.boundingBox()
      const inputBounds = await input.boundingBox()
      const returnBounds = await returnLink.boundingBox()
      assert.ok(inputBounds.y + inputBounds.height <= returnBounds.y, `${width}px: 退回修改应位于回答框下方`)
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, `${width}px: 重写按钮应完整留在视口内`)
      assert.ok(bounds.height >= (width === 375 ? 44 : 32), `${width}px: 重写按钮命中区域不足`)
      assert.ok(await section.locator('ul > li').evaluateAll(options => options.every(option => {
        const { left, right } = option.getBoundingClientRect()
        return left >= 0 && right <= document.documentElement.clientWidth && option.scrollWidth <= option.clientWidth
      })), `${width}px: 候选项横向溢出`)
      assert.ok(await card.evaluate(el => {
        const box = el.getBoundingClientRect()
        const lane = el.closest('.chat-bot-content').getBoundingClientRect()
        const input = el.querySelector('textarea').getBoundingClientRect()
        return Math.abs(box.width - lane.width) < 1 && input.right <= box.right &&
          el.scrollWidth <= el.clientWidth && document.scrollingElement.scrollWidth <= window.innerWidth
      }), `${width}px: 方案卡及输入框应完整留在消息列内`)
      const composer = page.locator('.group-chat-composer')
      const composerInput = composer.getByRole('textbox')
      const composerInputBounds = await composerInput.boundingBox()
      assert.ok(composerInputBounds && composerInputBounds.y >= 0 && composerInputBounds.y + composerInputBounds.height <= height,
        `${width}px: 底部聊天输入框应完整可见`)
      assert.ok(bounds.y + bounds.height <= (await composer.boundingBox()).y, `${width}px: 方案卡操作与底部输入框重叠`)
      const x = bounds.x + bounds.width / 2
      const y = bounds.y + bounds.height / 2
      assert.ok(await rewrite.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), { x, y }),
        `${width}px: 重写按钮应可点击`)
      if (width === 375) await rewrite.tap({ timeout: 5_000 })
      else await rewrite.click({ timeout: 5_000 })

      const receipt = card.getByRole('status').filter({ hasText: '已提交的回答' })
      await expect(receipt).toBeVisible()
      await expect(receipt.getByText('重写已派发，等待新版方案', { exact: true })).toBeVisible()
      assert.equal(await receipt.getByText('每页 30 条。', { exact: false }).textContent(), answer)
      await expect(card.getByRole('textbox')).toHaveCount(0)
      await expect(page.getByText('我把方案 v2 退回修改。', { exact: false })).toBeVisible()
      await expectInMessageArea(receipt)
      if (screenshotDir) {
        await message.evaluate(el => el.scrollIntoView({ block: 'nearest', behavior: 'instant' }))
        await expectInMessageArea(card)
        await page.screenshot({ path: join(screenshotDir, `plan-card-submitted-${width}.png`), timeout: 15_000 })
      }
      await card.getByRole('link', { name: '查看完整方案文档' }).click()
      const savedAnswer = page.getByText('修改意见', { exact: true }).locator('..')
      await expect(savedAnswer).toBeVisible()
      assert.equal(await savedAnswer.locator('p').textContent(), answer)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
console.log('plan-card-questions: ok')
