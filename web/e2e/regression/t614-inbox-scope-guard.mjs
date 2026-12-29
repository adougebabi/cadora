// cadora: T-614 C7
// 守护型：PC 与手机端收件箱的待处理分组结构与条目内容（标题、来源项目、状态、操作按钮）保持不变；
// 允许的连带改动只有吸顶区高度、筛选入口可见性、操作区排布、色条端点与内容区最大宽度，这里都不断言。
// 「已处理」分组在 C6 补了演示条目，只断言它排在所有待处理分组之后，不断言条数。
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

const expected = [
  ['需你拍板 / 确认', [
    ['T-91022 标本摘录原型（第 2 版）', '雾汐标本馆', '原型待确认', ['查看原型', '确认通过']],
    ['T-91099 跨多端公共收件箱超长标题', 'cadora', '待拍板', ['查看详情', '确认通过']],
    ['T-91021 展签插图已补占位，等待合并', '雾汐标本馆', '待合并', ['查看详情', '确认并合并']],
    ['标本草案应在同页确认', '雾汐标本馆', '提案待审', ['查看详情', '确认通过']],
  ]],
  ['异常与卡住', [
    ['琥珀演示节点 Codex 本地暂停', '雾汐标本馆', '额度受限', ['查看任务', '解除本地暂停']],
    ['T-91049 给草稿增加直接送审选项', 'cadora', '重试上限', ['查看任务', '再给 2 次机会']],
    ['T-91016 标本缩略图队列无法释放', '雾汐标本馆', '已打回 3 次', ['查看任务', '先调研']],
  ]],
  ['其他通知', [
    ['T-91020 2 条欠账', '雾汐标本馆', '欠账待补', ['查看详情', '派给 bot 补上']],
    ['灰岩演示节点已离线两天', '空间管理', '空间离线', ['查看详情', '知道了']],
  ]],
]

const clean = text => text.replace(/\s+/g, ' ').trim()

const browser = await chromium.launch()
try {
  for (const width of [390, 500, 768, 1280, 1440]) {
    const phone = width < 768
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: phone, reducedMotion: 'reduce' })
    await page.goto(`${base}/#/inbox`)
    await expect(page.locator('.inbox-card').first()).toBeVisible()
    const toggle = page.getByTestId('inbox-notices').getByRole('button', { name: /^其他通知/ })
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()

    const sections = page.locator('.inbox-content section.inbox-group')
    const headings = (await sections.locator('h2').allTextContents()).map(text => clean(text).replace(/\s*\(\d+\)$/, ''))
    assert.deepEqual(headings.slice(0, expected.length), expected.map(([title]) => title), `${width}: pending groups and their order`)
    assert.ok(headings.slice(expected.length).every(title => title === '已处理'), `${width}: only 已处理 follows the pending groups`)

    for (const [index, [title, cards]] of expected.entries()) {
      const section = sections.nth(index)
      assert.equal(clean(await section.locator('h2').innerText()).replace(/\s*\(\d+\)$/, ''), title)
      assert.match(clean(await section.locator('h2').innerText()), new RegExp(`\\(${cards.length}\\)$`), `${width}: ${title} count`)
      const rendered = section.locator('.inbox-card')
      await expect(rendered).toHaveCount(cards.length)
      for (const [i, [cardTitle, project, status, actions]] of cards.entries()) {
        const card = rendered.nth(i)
        assert.ok(clean(await card.locator('.inbox-card-title').innerText()).startsWith(cardTitle), `${width}: ${title} #${i + 1} title`)
        // PC shows the project badge; phones show the source line, which falls back to 空间管理 for space notices.
        if (!(project === '空间管理' && !phone)) await expect(card, `${width}: ${cardTitle} source`).toContainText(project)
        await expect(card, `${width}: ${cardTitle} status`).toContainText(status)
        assert.deepEqual((await card.locator('.inbox-card-actions button').allTextContents()).map(clean), actions, `${width}: ${cardTitle} actions`)
      }
    }
    await page.close()
  }
  console.log('ok t614-inbox-scope-guard')
} finally {
  await browser.close()
}
