// VITE_DATA=mock vite build && node e2e/t191-board.mjs dist ../artifacts/T-191
// T-191: PC board with status and label rows, three equal default lanes,
// folded design/merge/done toggles (red dot when hiding failed or blocked tasks), task id and bot as chips.
import { chromium, expect } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const [build = 'dist', out] = process.argv.slice(2)
if (out) await mkdir(out, { recursive: true })
const origin = 'http://cadora.test'
const browser = await chromium.launch()
try {
  for (const [width, height] of [[1280, 900], [390, 844], [768, 1024], [375, 812]]) {
    const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block', hasTouch: width < 1024 })
    page.setDefaultTimeout(30000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(origin + '/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({ path: join(resolve(build), path === '/' ? 'index.html' : path === '/api/space/usage' ? path + '.json' : path) })
    })
    await page.goto(origin + '/#/')
    await page.evaluate(() => localStorage.clear())
    await page.goto(origin + '/#/p/cc/group?tab=board')
    const board = page.getByTestId('kanban-board')
    await expect(board).toBeVisible()
    await expect(page.locator('main [data-slot=skeleton]')).toHaveCount(0)
    // T-242: both views use the same per-project snapshot.
    const panel = page.locator('section[aria-label="Bot 槽位"]').filter({hasText:'码头'})
    for (const route of ['p/cc/group?tab=board', 'spaces']) {
      await page.goto(origin + '/#/' + route)
      await expect(panel).toContainText('运行中 2')
      await expect(panel).toContainText('排队 1')
      await expect(panel).toContainText('每 3 秒更新')
      const dev = panel.getByRole('listitem').filter({hasText:'小克'})
      await expect(dev).toContainText('1/2')
      await expect(dev).toContainText('排队 1')
      await expect(panel).toContainText('预计恢复')
      expect(await panel.evaluate(el => [el, ...el.querySelectorAll('li')].every(node => node.scrollWidth <= node.clientWidth))).toBe(true)
      if (out) await page.screenshot({path: join(out, (route === 'spaces' ? 'spaces' : 'board') + '-' + width + '.png')})
      await panel.getByRole('button', {name:'码头 解除额度限制'}).click()
      await expect(page.getByRole('dialog').getByRole('button', {name:'解除额度限制'})).toBeVisible()
      await page.keyboard.press('Escape')
      if (route === 'spaces') await expect(page.locator('section[aria-label="Bot 槽位"]').filter({hasText:'ael'})).toContainText('运行中 0')
      await page.context().setOffline(true)
      await expect(panel).toContainText('运行中 未知')
      await page.context().setOffline(false)
      await expect(panel).toContainText('运行中 2')
    }
    await page.goto(origin + '/#/p/cc/group?tab=board')
    await expect(board).toBeVisible()
    if (width <= 768) {
      await expect(page.getByTestId('group-view-switcher')).toBeVisible()
      await page.getByRole('button', {name:'筛选',exact:true}).click()
      await page.getByTestId('label-filter-button').click()
      await expect(page.getByRole('menuitemradio', {name:'全部标签'})).toBeVisible()
      expect(errors).toEqual([])
      await page.close()
      continue
    }
    await expect(page.getByTestId('group-view-switcher')).toHaveCount(0)
    await expect(page.locator('.rail-team[href*="/p/cc/"] .rail-count')).toHaveText('2 运行中 · 1 排队')
    const toolbar = page.getByTestId('board-toolbar')

    // C1: segments 全部 / 需人工介入 / 运行中, a search box, the new-task button; no 已合并 chip.
    const segments = toolbar.getByTestId('status-filters').getByRole('button')
    await expect(segments).toHaveCount(3)
    await expect(segments.nth(0)).toContainText('全部')
    await expect(segments.nth(1)).toContainText('需人工介入')
    await expect(segments.nth(2)).toContainText('运行中')
    await expect(toolbar.getByRole('searchbox')).toBeVisible()
    const labels = toolbar.getByRole('group', {name:'按标签筛选'})
    for (const name of ['全部标签','bug','优化','技术债']) {
      await expect(labels.getByRole('button',{name,exact:true})).toBeVisible()
    }
    expect((await labels.boundingBox()).y).toBeGreaterThan((await segments.first().boundingBox()).y)
    if (width >= 1024) {
      // C3: three equal default lanes.
      const lanes = board.locator(':scope > section[data-lane]')
      await expect(lanes).toHaveCount(3)
      expect(await lanes.evaluateAll(els => els.map(e => e.dataset.lane))).toEqual(['todo', 'doing', 'verify'])
      const widths = await lanes.evaluateAll(els => els.map(e => e.getBoundingClientRect().width))
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1)
    }

    // C4: merge holds a conflicted task (T-27) -> red dot; design has none.
    await expect(page.getByTestId('lane-reminder-merge')).toBeVisible()
    await expect(page.getByTestId('lane-reminder-design')).toHaveCount(0)
    await expect(page.getByTestId('toggle-merge-lane')).toHaveAttribute('aria-label', /失败或阻塞/)
    await expect(page.getByTestId('toggle-done-lane')).toContainText('已完成')

    // C6: card task numbers and bots are chips; no raw @name text on cards.
    const cards = board.locator('li[data-task-id]')
    const n = await cards.count()
    for (let i = 0; i < n; i++) {
      const card = cards.nth(i)
      const id = await card.getAttribute('data-task-id')
      await expect(card.locator(`[data-task-chip="${id}"]`).first()).toBeVisible()
      expect(await card.innerText()).not.toMatch(/@\S/)
    }
    await expect(board.locator('[data-bot-chip]').first()).toBeVisible()
    if (out) await page.screenshot({ path: `${out}/board-${width}.png` })

    // C2: the label menu opens next to search.
    await toolbar.getByTestId('label-filter-button').click()
    await expect(page.getByTestId('label-filters')).toBeVisible()
    await expect(page.getByRole('menuitemradio', { name: '全部标签' })).toBeVisible()
    if (out) await page.screenshot({ path: `${out}/board-labels-${width}.png` })
    await page.keyboard.press('Escape')

    // C5: toggles expand lanes in place; URL stays the same.
    const url = page.url()
    for (const lane of ['design', 'merge', 'done']) {
      await page.getByTestId(`toggle-${lane}-lane`).click()
      await expect(page.locator(`#lane-${lane}-section`)).toBeAttached()
    }
    expect(page.url()).toBe(url)
    await expect(page.getByTestId('lane-reminder-merge')).toHaveCount(0)
    if (out) await page.screenshot({ path: `${out}/board-expanded-${width}.png` })

    // Clicking a task chip opens that task.
    await page.locator('li[data-task-id="T-27"] [data-task-chip="T-27"]').click()
    await expect(page).toHaveURL(/\/task\/T-27/)

    expect(errors).toEqual([])
    console.log(`ok ${width}: two toolbar rows, labels visible, 3 default lanes, merge red dot, chips on ${n} cards`)
    await page.close()
  }
} finally {
  await browser.close()
}
