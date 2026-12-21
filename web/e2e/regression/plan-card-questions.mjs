// cadora: T-644 C1 C2 C3
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch()

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 375 })
    try {
      await page.goto(`${base}/#/p/cadora/group`)
      const card = page.locator('[data-message-id="cad-plan-ready"] article')
      const section = card.getByRole('region', { name: '待拍板问题', exact: true })
      await expect(section).toBeVisible()
      const questions = section.locator('ol > li')
      await expect(questions).toHaveCount(2)
      for (const [index, [question, recommendation, alternative]] of [
        ['摘录册要不要分页？', '要，每页 50 条', '先不分页'],
        ['来源消息被删除后，如何处理摘录？', '同时删除对应摘录', '保留摘录，标注来源已删除'],
      ].entries()) {
        const row = questions.nth(index)
        await expect(row.getByText(question, { exact: true })).toBeVisible()
        const options = row.getByRole('listitem')
        await expect(options).toHaveCount(2)
        const recommended = options.filter({ hasText: recommendation })
        const other = options.filter({ hasText: alternative })
        await expect(recommended).toBeVisible()
        await expect(recommended.getByText('推荐', { exact: true })).toBeVisible()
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
      const rewrite = section.getByRole('button', { name: '按这个重写' })
      await expect(rewrite).toBeDisabled()
      const answer = '1. 每页 30 条。\n2. 保留摘录并标注来源已删除。'
      await input.fill(answer)
      const bounds = await rewrite.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, `${width}px: 重写按钮应完整留在视口内`)
      assert.ok(bounds.height >= (width === 375 ? 44 : 32), `${width}px: 重写按钮命中区域不足`)
      assert.ok(await section.locator('ul > li').evaluateAll(options => options.every(option => {
        const { left, right } = option.getBoundingClientRect()
        return left >= 0 && right <= document.documentElement.clientWidth && option.scrollWidth <= option.clientWidth
      })), `${width}px: 候选项横向溢出`)
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth), `${width}px: 方案卡内容横向溢出`)
      await rewrite.click()

      const receipt = card.getByRole('status').filter({ hasText: '已提交的回答' })
      await expect(receipt).toBeVisible()
      assert.equal(await receipt.locator('p').innerText(), answer)
      await expect(card.getByRole('textbox')).toHaveCount(0)
      await expect(page.getByText('方案 v3', { exact: true })).toBeVisible()
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
console.log('plan-card-questions: ok')
