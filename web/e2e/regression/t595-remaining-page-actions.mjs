// cadora: T-595 C2
import { chromium, expect } from '@playwright/test'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()
const button = (root, name) => root.getByRole('button', { name, exact: true })

try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width <= 768,
      reducedMotion: 'reduce',
    })
    const open = path => page.goto(`${base}/#${path}`)

    await open('/p/cadora/group')
    const card = page.locator('[data-message-id="cad-guide-acceptance"] article')
    const report = button(card, '查看验收报告 · 6 项检查通过 · 无未验证项')
    await expect(report).toHaveAttribute('data-button-variant', 'ghost')
    await expect(report).toHaveText('6 项检查通过 · 无未验证项')
    const footer = card.locator('[data-pattern-action-group]')
    await expect(footer.getByRole('button')).toHaveText(['查看任务', '确认并合并'])
    await expect(card.locator('[data-pattern-badge]').filter({ hasText: '验收通过' })).toBeVisible()
    await expect(card.locator('[data-pattern-badge][data-button-variant]')).toHaveCount(0)
    await expect(card.locator('[data-task-chip]').filter({ hasText: 'T-91324' })).toBeVisible()
    await expect(card.locator('[data-task-chip][data-button-variant]')).toHaveCount(0)
    await report.click()
    const reportDialog = page.getByRole('dialog', { name: 'T-91324 · 验收报告' })
    await expect(reportDialog).toBeVisible()
    await button(reportDialog, '关闭').click()
    await expect(reportDialog).toBeHidden()

    const dispatch = page.locator('[data-message-id="cad-batch"]')
    const showDetails = button(dispatch, '查看全部派工及依赖链')
    await expect(showDetails).toHaveAttribute('data-button-variant', 'ghost')
    await expect(showDetails).toHaveAttribute('aria-expanded', 'false')
    await showDetails.click()
    const hideDetails = button(dispatch, '收起派工及依赖链')
    await expect(hideDetails).toHaveAttribute('aria-expanded', 'true')
    await expect(dispatch.getByText(/^前置任务/).first()).toBeVisible()
    await hideDetails.click()
    await expect(showDetails).toHaveAttribute('aria-expanded', 'false')
    await expect(dispatch.getByText(/^前置任务/)).toHaveCount(0)

    await open('/inbox')
    const filter = page.getByRole('button', { name: /^需你拍板 \(\d+\)$/ })
    await expect(filter).toHaveAttribute('data-ui-chip')
    await expect(filter).not.toHaveAttribute('data-button-variant')
    await filter.click()
    await expect(filter).toHaveAttribute('aria-pressed', 'true')
    const prototype = page.getByRole('article').filter({ hasText: 'T-91022 标本摘录原型（第 2 版）' })
    const actions = prototype.locator('.inbox-card-actions')
    await expect(actions.getByRole('button')).toHaveText(['查看原型', '确认通过'])
    const view = button(actions, '查看原型')
    await expect(view).toHaveAttribute('data-button-variant', 'secondary')
    await view.click()
    await expect(page).toHaveURL(/#\/proto\/[^?]+\?task=T-91022$/)

    await open('/p/cadora/knowledge')
    const memory = page.getByRole('listitem').filter({ hasText: '批次恢复日志按工作区编号分组' })
    await expect(memory.getByRole('button')).toHaveText(['确认', '删除'])
    const confirm = button(memory, '确认')
    const remove = button(memory, '删除')
    await expect(confirm).toHaveAttribute('data-button-variant', 'primary')
    await expect(remove).toHaveAttribute('data-button-variant', 'danger')
    const gap = await remove.evaluate(el => {
      const before = el.previousElementSibling.getBoundingClientRect()
      const danger = el.getBoundingClientRect()
      return Math.hypot(Math.max(0, danger.left - before.right), Math.max(0, danger.top - before.bottom))
    })
    expect(gap).toBeGreaterThanOrEqual(20)
    await confirm.click()
    await expect(confirm).toHaveCount(0)
    await expect(memory).toBeVisible()
    await remove.click()
    await expect(memory).toHaveCount(0)

    await page.close()
  }
  console.log('t595-remaining-page-actions: ok')
} finally {
  await browser.close()
}
