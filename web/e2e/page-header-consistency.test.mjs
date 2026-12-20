// cadora: T-612 C1 C2 C3 C4 C5
// With the mock preview running: BASE_URL_PREVIEW=http://localhost:4173 node --test web/e2e/page-header-consistency.test.mjs
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, expect } from '@playwright/test'

const base = process.env.BASE_URL_PREVIEW ?? 'http://localhost:4173'
const pages = [
  { path: '/', title: /工作台$/ },
  { path: '/#/inbox', title: /^公共收件箱$/ },
  { path: '/#/settings', title: /设置$/ },
]

let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

async function openPage(page, { path, title }) {
  await page.goto(new URL(path, base).href)
  const main = page.getByRole('main')
  const header = main.locator('header').filter({ has: page.getByRole('heading', { level: 1, name: title }) })
  await expect(header).toBeVisible()
  return header
}

for (const width of [375, 390, 500, 768, 1280, 1440]) {
  test(`${width}px: consistent page headers and aligned settings tabs`, async () => {
    const mobile = width <= 768
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: mobile })
    try {
      const headers = []
      const backIcons = []
      for (const [index, target] of pages.entries()) {
        const header = await openPage(page, target)
        headers.push(await header.evaluate(element => {
          const row = element.getBoundingClientRect()
          const main = element.closest('main').getBoundingClientRect()
          const style = getComputedStyle(element)
          return {
            height: row.height,
            left: row.left - main.left,
            bottom: row.bottom - main.top,
            paddingLeft: style.paddingLeft,
            paddingRight: style.paddingRight,
            borderWidth: style.borderBottomWidth,
            borderStyle: style.borderBottomStyle,
            borderColor: style.borderBottomColor,
            background: style.backgroundColor,
            titleSize: getComputedStyle(element.querySelector('h1')).fontSize,
          }
        }))
        if (mobile) {
          const back = header.getByRole('button', { name: '返回', exact: true })
          await expect(back).toHaveCount(index === 0 ? 0 : 1)
          if (index > 0) {
            await expect(back).toHaveText('')
            backIcons.push(await back.locator('svg').evaluate(svg => svg.innerHTML))
          }
          const actionName = ['工作台操作', '全部已读'][index]
          if (actionName) {
            const action = header.getByRole('button', { name: actionName, exact: true })
            await expect(action).toBeVisible()
            assert.equal((await action.boundingBox()).height, 32)
          }
          await expect(header.getByRole('button')).toHaveCount(index === 1 ? 2 : 1)
        }
        assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth))
      }

      const [reference, ...others] = headers
      assert.equal(reference.height, mobile ? 48 : 56)
      assert.equal(reference.paddingLeft, mobile ? '16px' : '24px')
      assert.equal(reference.paddingRight, reference.paddingLeft)
      assert.equal(reference.borderWidth, '1px')
      assert.equal(reference.borderStyle, 'solid')
      for (const header of others) assert.deepEqual(header, reference)
      if (mobile) assert.equal(backIcons[0], backIcons[1])

      const tablist = page.getByRole('tablist', { name: '全局设置' })
      const firstCard = page.getByRole('tabpanel').locator('section').filter({
        has: page.getByRole('heading', { name: '外观主题' }),
      })
      await expect(firstCard).toBeVisible()
      const tab = await tablist.boundingBox()
      const card = await firstCard.boundingBox()
      assert.ok(Math.abs(tab.x - card.x) < 1, 'tab and card left edges')
      assert.ok(Math.abs(tab.x + tab.width - card.x - card.width) < 1, 'tab and card right edges')
      assert.ok(card.y - (tab.y + tab.height) <= 13, 'one spacing step below the tab underline')
    } finally {
      await page.close()
    }
  })
}

test('390px: consolidated workbench actions, mark read, and return links work', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  try {
    const workbench = await openPage(page, pages[0])
    const actions = workbench.getByRole('button', { name: '工作台操作' })
    await actions.evaluate(button => button.click())
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['搜索', '空间', '新建项目'])
    await menu.getByRole('menuitem', { name: '搜索' }).evaluate(item => item.click())
    const search = workbench.getByRole('searchbox', { name: '搜索项目或消息' })
    await expect(search).toBeVisible()
    assert.equal((await workbench.boundingBox()).height, 48)
    await search.dispatchEvent('keydown', { key: 'Escape', bubbles: true })
    await expect(actions).toBeFocused()

    const inbox = await openPage(page, pages[1])
    const markRead = inbox.getByRole('button', { name: '全部已读', exact: true })
    await expect(markRead).toBeEnabled()
    await markRead.evaluate(button => button.click())
    await expect(markRead).toBeDisabled()
    await expect(markRead).toHaveAttribute('aria-busy', 'false')
    await inbox.getByRole('button', { name: '返回' }).evaluate(button => button.click())
    await expect(page.getByRole('main').getByRole('heading', { name: '工作台', level: 1 })).toBeVisible()

    const settings = await openPage(page, pages[2])
    await page.getByRole('tab', { name: '模型档位' }).evaluate(tab => tab.click())
    await expect(page.getByRole('tab', { name: '模型档位' })).toHaveAttribute('aria-selected', 'true')
    await settings.getByRole('button', { name: '返回' }).evaluate(button => button.click())
    await expect(page.getByRole('main').getByRole('heading', { name: '工作台', level: 1 })).toBeVisible()
  } finally {
    await page.close()
  }
})
