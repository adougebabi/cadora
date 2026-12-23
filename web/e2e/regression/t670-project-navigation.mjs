// cadora: T-670 C1
// cadora: T-670 C2
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'

const base = new URL(process.argv[2])
const views = [
  ['group', '项目群聊', '项目组', '[data-message-id]'],
  ['group?tab=board', '任务看板', '任务看板', '.board-card-list'],
  ['knowledge', '项目知识', '项目知识', 'main article'],
  ['automations', '自动化', '自动化', '[aria-label="项目自动化"]'],
]
const url = path => new URL('/#/p/cadora/' + path, base).href
const widths = [769, 810, 900, 960, 1023]

function headerMetrics(header) {
  return header.evaluate(element => {
    const { top, bottom, height } = element.getBoundingClientRect()
    const { paddingLeft, paddingRight, borderBottomWidth, borderBottomStyle, borderBottomColor } = getComputedStyle(element)
    return { top, bottom, height, paddingLeft, paddingRight, borderBottomWidth, borderBottomStyle, borderBottomColor }
  })
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' })
  const main = page.getByRole('main')
  const header = page.getByTestId('group-bar')
  await test('C1: tablet project page headers match the PM page', async () => {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto(url('pm'))
      const reference = main.locator('header').filter({ has: page.getByRole('heading', { name: /PM 直连$/, level: 1 }) })
      await expect(reference).toBeVisible()
      const metrics = await headerMetrics(reference)
      for (const [path, , title] of views) {
        await page.goto(url(path))
        await expect(header.getByRole('heading', { name: new RegExp(title + '$'), level: 1 })).toBeVisible()
        assert.deepEqual(await headerMetrics(header), metrics, `${width}px ${path}`)
        await expect(header.getByRole('tablist', { name: '项目导航' })).toHaveCount(0)
      }
    }
  })

  await test('C2: separate tabs stay visible, switch views and leave one vertical scroller', async () => {
    const navigation = main.locator('header + [data-sub-header-bar]').getByRole('tablist', { name: '项目导航' })
    const tabs = navigation.getByRole('tab')
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto(url(views[0][0]))
      for (const [index, [path, label, title, ready]] of views.entries()) {
        if (index > 0) await navigation.getByRole('tab', { name: new RegExp('^' + label) }).evaluate(tab => tab.click())
        await expect(page).toHaveURL(url(path))
        const heading = header.getByRole('heading', { name: new RegExp(title + '$'), level: 1 })
        await expect(heading).toBeVisible()
        await page.locator(ready).first().waitFor({ state: 'attached' })
        await expect(tabs).toHaveCount(views.length)
        await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true')
        await expect(tabs.nth(1)).toHaveAccessibleName(/^任务看板\s*\(\d+\)$/)
        await expect(tabs.nth(2)).toHaveAccessibleName(/^项目知识\s*\(\d+\)/)
        const headingBox = await heading.boundingBox()
        const barBox = await navigation.boundingBox()
        assert.ok(headingBox.y >= 0 && headingBox.y + headingBox.height <= barBox.y, `${width}px ${path}: title above tabs`)
        const clip = await navigation.locator('..').boundingBox()
        for (const tab of await tabs.all()) {
          const box = await tab.boundingBox()
          assert.ok(box && box.x >= clip.x && box.x + box.width <= clip.x + clip.width &&
            box.y >= 0 && box.y + box.height <= 844, `${width}px ${path}: every tab fits`)
        }
        const layout = await main.evaluate(root => {
          const doc = document.scrollingElement
          const scrollers = [doc, root, ...root.querySelectorAll('*')].filter(element =>
            element.clientHeight > 0 && element.scrollHeight > element.clientHeight &&
            (element === doc || /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)))
          return {
            overflow: Math.max(doc.scrollWidth - doc.clientWidth, root.scrollWidth - root.clientWidth),
            scrollers: scrollers.map(element => element === root ? 'main' : element.id || element.localName),
          }
        })
        assert.ok(layout.overflow <= 0, `${width}px ${path}: no horizontal overflow`)
        if (path === 'automations') {
          assert.ok(layout.scrollers.every(id => id === 'main'), `${width}px ${path}`)
        } else {
          assert.deepEqual(layout.scrollers, [index === 0 ? 'group-chat-scroll' : 'main'], `${width}px ${path}`)
        }
      }
      await tabs.nth(2).evaluate(tab => {
        tab.focus()
        tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
      })
      await expect(page).toHaveURL(url('group'))
      await expect(tabs.nth(0)).toBeFocused()
      await tabs.nth(0).dispatchEvent('keydown', { key: 'End', bubbles: true })
      await expect(page).toHaveURL(url('automations'))
      await expect(tabs.nth(3)).toBeFocused()
      await expect(tabs.nth(2)).toHaveAccessibleName(/^项目知识\s*\(\d+\)\s*待审$/)
    }
  })
} finally {
  await browser.close()
}
