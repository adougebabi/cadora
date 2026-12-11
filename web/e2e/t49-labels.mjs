// Usage: VITE_DATA=mock pnpm --dir web build && node web/e2e/t49-labels.mjs
// Uses Playwright routing to serve the built demo without opening a local port.
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const out = process.argv[2] ?? fileURLToPath(new URL('../../docs/screenshots/t-49/', import.meta.url))
const url = 'http://localhost:4949/'
const boardUrl = `${url}#/p/cc/group?tab=board`
await mkdir(out, { recursive: true })

const browser = await chromium.launch()
try {
  for (const width of [375, 768]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 1,
      isMobile: width === 375,
      hasTouch: width === 375,
      serviceWorkers: 'block',
    })
    await context.route(`${url}**`, (route) => {
      const path = new URL(route.request().url()).pathname.slice(1) || 'index.html'
      return route.fulfill({ path: resolve(dist, path) })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(boardUrl)
    const board = page.getByTestId('kanban-board')
    const card = (id) => board.locator(`[data-lane-list] > li[data-task-id="${id}"]`)
    const cardLabels = (id) => card(id).getByRole('group', { name: '标签', exact: true })
    const filter = page.getByRole('group', { name: '按标签筛选' })
    const chip = (name) => filter.getByRole('button', { name, exact: true })

    // C1 / C4 (C-12, U-16): two labels plus a count in the title row, and no empty group.
    await expect(cardLabels('T-28')).toHaveText('新功能体验+1')
    await expect(card('T-28').getByRole('heading').locator('..').getByRole('group', { name: '标签' })).toBeVisible()
    await expect(cardLabels('T-16')).toHaveCount(0)
    await expect(card('T-16')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: resolve(out, `board-${width}.png`) })

    // C3 (C-12, U-39): filter by a hidden third label and by a child whose parent does not match.
    await chip('收藏').click()
    await expect(board.locator('[data-lane-list] > li[data-task-id]')).toHaveCount(1)
    await expect(card('T-28')).toBeVisible()
    await page.reload()
    await expect(chip('收藏')).toHaveAttribute('aria-pressed', 'true')
    await expect(card('T-28')).toBeVisible()
    await expect(card('T-26')).toHaveCount(0)
    await chip('技术债').click()
    await expect(card('T-23')).toBeVisible()
    await expect(card('T-28')).toHaveCount(0)
    await chip('全部').click()
    await expect(card('T-26')).toBeVisible()

    // C2 / C4 (C-01, C-02, C-12, U-70, U-73): edit all labels, validate, persist, clear.
    await card('T-28').getByRole('link', { name: '收藏功能上线' }).click()
    const labels = page.getByRole('region', { name: '标签' })
    await expect(labels.getByRole('listitem')).toHaveText(['新功能', '体验', '收藏'])
    await labels.getByRole('button', { name: '编辑标签' }).click()
    await expect(labels.getByRole('button', { name: '移除标签「收藏」' })).toBeVisible()
    await page.screenshot({ path: resolve(out, `detail-${width}.png`) })
    await labels.getByRole('button', { name: '移除标签「体验」' }).click()
    await expect(labels.getByRole('button', { name: '移除标签「收藏」' })).toBeFocused()
    const input = labels.getByRole('combobox', { name: '标签名称' })
    await input.fill('长'.repeat(21))
    await labels.getByRole('button', { name: '添加' }).click()
    await expect(labels.getByRole('alert')).toContainText('最多 20 个字')
    await input.fill('2026')
    await input.press('Enter')
    await expect(labels.getByRole('listitem')).toHaveText(['新功能', '收藏', '2026'])
    await labels.getByRole('button', { name: '保存标签' }).click()
    await expect(labels.getByRole('status')).toHaveText('标签已保存')
    await page.reload()
    await expect(labels.getByRole('listitem')).toHaveText(['新功能', '收藏', '2026'])

    await page.goto(boardUrl)
    await chip('2026').click()
    await page.reload()
    await expect(chip('2026')).toHaveAttribute('aria-pressed', 'true')
    await expect(card('T-28')).toBeVisible()
    await expect(card('T-18')).toHaveCount(0)
    await card('T-28').getByRole('link', { name: '收藏功能上线' }).click()
    await labels.getByRole('button', { name: '编辑标签' }).click()
    for (const label of ['新功能', '收藏', '2026']) {
      await labels.getByRole('button', { name: `移除标签「${label}」` }).click()
    }
    await labels.getByRole('button', { name: '保存标签' }).click()
    await expect(labels.getByRole('status')).toHaveText('标签已保存')
    await expect(labels.getByRole('list')).toHaveCount(0)
    await page.goBack()
    await expect(chip('2026')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('status').filter({ hasText: '没有带「2026」标签的任务' })).toBeVisible()
    await chip('全部').click()
    await expect(card('T-28')).toBeVisible()
    await expect(cardLabels('T-28')).toHaveCount(0)
    expect(errors).toEqual([])

    // C5 (U-16, U-39): board and detail screenshots written at both viewport widths.
    await context.close()
    console.log(`${width}px: C1–C5 passed`)
  }
} finally {
  await browser.close()
}
