// cadora: T-644 C1 C2 C3
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const screenshotDir = process.env.PLAN_CARD_SCREENSHOT_DIR
const browser = await chromium.launch()

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375 })
    try {
      await page.goto(`${base}/#/p/cadora/group`)
      const card = page.locator('[data-message-id="cad-plan-ready"] article')
      const section = card.getByRole('region', { name: '待拍板问题', exact: true })
      await expect(section).toBeVisible({ timeout: 15_000 })
      await expect(card).toBeInViewport({ ratio: 0.99 })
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
      await expect(rewrite).toBeDisabled()
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `plan-card-${width}.png`) })

      const answer = '1. 每页 30 条。\n  2. 保留摘录并标注来源已删除。'
      // Use Chromium's editing command so the textarea receives its native input event.
      await input.evaluate((textarea, value) => {
        textarea.focus()
        document.execCommand('insertText', false, value)
      }, answer)
      await expect(input).toHaveValue(answer)
      await expect(rewrite).toBeEnabled()
      const bounds = await rewrite.boundingBox()
      const inputBounds = await input.boundingBox()
      const returnBounds = await returnLink.boundingBox()
      const approveBounds = await approve.boundingBox()
      assert.ok(inputBounds.y + inputBounds.height <= returnBounds.y, `${width}px: 退回修改应位于回答框下方`)
      assert.ok(Math.abs(bounds.y - approveBounds.y) < 1 && bounds.x + bounds.width <= approveBounds.x,
        `${width}px: 按这个重写应在确认方案并开任务左侧`)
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
      await expect(composerInput).toBeInViewport({ ratio: 1 })
      assert.ok(bounds.y + bounds.height <= (await composer.boundingBox()).y, `${width}px: 方案卡操作与底部输入框重叠`)
      await rewrite.evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect()
        const target = document.elementFromPoint(x + width / 2, y + height / 2)
        if (!target || !button.contains(target)) throw new Error('重写按钮没有可点击的命中区域')
        button.click()
      })

      const receipt = card.getByRole('status').filter({ hasText: '已提交的回答' })
      await expect(receipt).toBeVisible()
      await expect(receipt.getByText('重写已派发，等待新版方案', { exact: true })).toBeVisible()
      assert.equal(await receipt.getByText('每页 30 条。', { exact: false }).textContent(), answer)
      await expect(card.getByRole('textbox')).toHaveCount(0)
      await expect(page.getByText('方案 v3', { exact: true })).toBeVisible()
      await expect(receipt).toBeInViewport({ ratio: 1 })
      if (screenshotDir) {
        await card.evaluate(el => el.closest('[data-message-id]').scrollIntoView({ block: 'nearest', behavior: 'instant' }))
        await page.screenshot({ path: join(screenshotDir, `plan-card-submitted-${width}.png`) })
      }
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
console.log('plan-card-questions: ok')
