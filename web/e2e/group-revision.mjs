// Run against VITE_DATA=mock with node e2e/group-revision.mjs <base-url> <output-directory>
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
const [base, out] = process.argv.slice(2)
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  for (const width of [375, 390, 768, 769, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' })
    const shot = name => page.screenshot({ path: `${out}/${width}-${name}.png`, animations: 'disabled' })
    const row = id => page.locator(`[data-message-id="${id}"]`)
    const visit = async path => {
      await page.goto(`${base}/#/p/cadora/${path}`)
      await page.reload()
      if (path !== 'pm') {
        const bar = page.getByTestId('group-bar')
        await expect(bar).toBeVisible()
        const switcher = bar.getByTestId('group-view-switcher')
        const back = bar.getByRole('button', { name: '返回', exact: true })
        if (width < 769) {
          await expect(switcher).toBeVisible()
          await expect(back).toBeVisible()
          await expect(bar.locator('nav')).toHaveCount(0)
        } else {
          await expect(switcher).toHaveCount(0)
          await expect(back).toHaveCount(0)
          await expect(bar.locator('h1')).toHaveText(/cadora.*\/ 项目组/)
          await expect(bar).toContainText(/在线智能体 \d+/)
          await expect(bar.locator('nav button')).toHaveText([/项目群聊/, /任务看板\s*\(\d+\)/, /项目知识\s*\(\d+\)/])
          await expect(bar.locator('nav [aria-pressed=true]')).toContainText(path === 'group' ? '项目群聊' : path === 'knowledge' ? '项目知识' : '任务看板')
        }
      }
    }
    for (const chat of ['group', 'pm']) {
      await visit(chat)
      const avatars = page.getByRole('log').locator('[data-slot="message-avatar"]:visible')
      await expect(row(chat + ':cadora-report').locator('[data-slot="message-avatar"] svg').first()).toBeVisible()
      for (const avatar of await avatars.all()) {
        await expect(avatar.locator('svg').first()).toBeVisible()
        await expect(avatar).toHaveText('')
      }
      const ids = [`${chat}:cadora-design`, `${chat}:cadora-report`, `${chat}:cadora-commit`]
      if (chat === 'group') ids.push('cad-batch', 'cad-assign', 'cad-pass')
      for (const id of ids) {
        const card = row(id).locator('article').first()
        await expect(card).toHaveCSS('border-top-width', '1px')
        await expect(card).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await row(id).evaluate(el => el.scrollIntoView({block: 'center'}))
        expect(await card.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width)
        await shot(id.replace(':', '-'))
      }
      if (chat === 'group' || width < 769) {
        const commit = row(chat + ':cadora-commit')
        await commit.getByRole('button', { name: '展开全部', exact: false }).click()
        await expect(commit).toContainText('已显示完整路径')
        await commit.getByRole('button', { name: '收起文件列表' }).click()
      }
      if (chat === 'group') {
        await row('cad-pass').getByRole('button', { name: '查看完整验收报告' }).click()
        await expect(page.getByRole('dialog')).toContainText('切换后只显示当前项目的任务')
        await page.keyboard.press('Escape')
      }
      const summary = page.locator('summary').filter({hasText: '条状态更新'}).last()
      await expect(summary).toHaveText(chat === 'group' ? '2 条状态更新' : '3 条状态更新')
      const updates = summary.locator('..')
      await expect(updates).toHaveJSProperty('open', false)
      await summary.scrollIntoViewIfNeeded()
      await shot(chat + '-folded')
      await summary.click()
      await expect(updates).toHaveJSProperty('open', true)
      await expect(updates).toContainText(chat === 'group' ? '1.07 GB' : '72 MB')
      await expect(updates).not.toContainText('字节')
      if (chat === 'group') {
        const note = row('cad-kp')
        await expect(note.getByRole('button', { name: '展开详情' })).toHaveCount(0)
        await expect(note.locator('li strong').first()).toBeVisible()
        await expect(note.locator('code')).toContainText('git worktree')
        if (width >= 769) {
          const bubble = note.locator('[data-slot=message-bubble]')
          await expect(bubble).toHaveCSS('border-top-width', '0px')
          await expect(bubble).toHaveClass(/\bbg-muted\b/)
          await expect(bubble.locator('..')).toHaveCSS('max-width', '85%')
          await expect(note).not.toContainText('智能体')
        }
        await shot('details')
        await note.getByRole('link', {name:'查看知识提案 KP-12'}).click()
        await expect(page.locator('#KP-12')).toBeInViewport()
      } else {
        await expect(row('cad-p4').getByRole('link', { name: '查看知识提案 KP-12' })).toBeVisible()
        await expect(page.getByTestId('thinking-line').locator('[data-slot="message-avatar"]')).toHaveCount(0)
        await shot('pm-updates')
      }
    }
    for (const view of ['group?tab=board', 'knowledge']) {
      await visit(view)
      await shot(view === 'knowledge' ? 'knowledge' : 'board')
    }
    await page.close()
  }
} finally {
  await browser.close()
}
