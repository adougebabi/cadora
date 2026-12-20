// cadora: T-613 C1 C2 C3 C4 C5 C6
// Build with VITE_DATA=mock in web, then run node --test web/e2e/page-header-consistency.test.mjs from the repo root.
// BASE_URL_PREVIEW optionally points to a running mock preview.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.env.BASE_URL_PREVIEW
const base = preview ?? 'http://cadora.test'
const pages = [
  { path: '/', title: /工作台$/ },
  { path: '/#/inbox', title: /^公共收件箱$/ },
  { path: '/#/settings', title: /设置$/ },
]
const group = { path: '/#/p/cadora/group', title: /项目组$/ }

let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

async function newPage(width, height = 900) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: width <= 768,
    serviceWorkers: 'block',
  })
  if (!preview) {
    await page.route(`${base}/**`, route => {
      const { pathname } = new URL(route.request().url())
      const file = pathname === '/' ? 'index.html' : pathname.slice(1)
      return route.fulfill({ path: fileURLToPath(new URL(`../dist/${file}`, import.meta.url)) })
    })
  }
  return page
}

async function openPage(page, { path, title }) {
  await page.goto(new URL(path, base).href)
  const main = page.getByRole('main')
  const header = main.locator('header').filter({ has: page.getByRole('heading', { level: 1, name: title }) })
  await expect(header).toBeVisible()
  return header
}

function headerGeometry(header) {
  return header.evaluate(element => {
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
  })
}

async function expectPageScroll(page) {
  const result = await page.getByRole('main').evaluate(main => {
    const nested = [...main.querySelectorAll('*')].filter(element =>
      element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1 &&
      /^(auto|scroll)$/.test(getComputedStyle(element).overflowY))
    main.scrollTop = main.scrollHeight
    const position = main.scrollTop
    main.scrollTop = 0
    return {
      horizontalOverflow: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
      nestedScrollers: nested.length,
      bottom: main.scrollHeight - main.clientHeight,
      position,
    }
  })
  assert.ok(result.horizontalOverflow <= 0, 'page fits the viewport')
  assert.equal(result.nestedScrollers, 0, 'only the layout scrolls vertically')
  assert.ok(Math.abs(result.position - result.bottom) <= 1, 'the layout can scroll to the bottom')
}

for (const width of [375, 390, 500, 768, 1280, 1440]) {
  test(`${width}px: consistent page headers and aligned settings tabs`, async () => {
    const mobile = width <= 768
    const page = await newPage(width)
    try {
      const inboxReference = mobile ? await headerGeometry(await openPage(page, group)) : undefined
      const headers = []
      for (const [index, target] of pages.entries()) {
        const header = await openPage(page, target)
        const geometry = await headerGeometry(header)
        if (index === 1 && inboxReference) assert.deepEqual(geometry, inboxReference)
        else headers.push(geometry)
        if (mobile) {
          const back = header.getByRole('button', { name: '返回', exact: true })
          await expect(back).toHaveCount(index === 0 ? 0 : 1)
          if (index > 0) await expect(back).toHaveText('')
          const actionName = ['工作台操作', '全部已读'][index]
          if (actionName) {
            const action = header.getByRole('button', { name: actionName, exact: true })
            await expect(action).toBeVisible()
            // One compact 32px control (h-8) inside a 44px hit box that fits the 48px bar.
            assert.equal((await action.locator('span').first().boundingBox()).height, 32)
            assert.ok((await action.boundingBox()).height <= 48)
          }
          await expect(header.getByRole('button')).toHaveCount(index === 1 ? 2 : 1)
        }
        if (index === 1) {
          const firstFilter = page.getByRole('button', { name: /^全部 \(/ }).first()
          const firstCard = page.getByRole('region', { name: /^需你拍板/ }).getByRole('listitem').first()
          await expect(firstCard).toBeVisible()
          const filter = await firstFilter.boundingBox()
          const card = await firstCard.boundingBox()
          const row = await header.boundingBox()
          assert.ok(Math.abs(filter.x - card.x) < 1, 'inbox filters and cards share the left gutter')
          assert.ok(filter.y > row.y + row.height, 'inbox filters have breathing room below the title row')
          await expectPageScroll(page)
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
  const page = await newPage(390, 844)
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

for (const width of [375, 390, 768, 1280]) {
  test(`${width}px: project and chat headers follow their layout`, async () => {
    const mobile = width <= 768
    const page = await newPage(width, 844)
    const projectPages = [
      { path: '/#/p/cadora/pm', title: /PM 直连$/ },
      { path: '/#/p/cadora/group', title: /项目组$/ },
      { path: '/#/p/mist-tide/task/T-91021', title: /任务详情$/ },
      { path: '/#/spaces', title: /空间/ },
      { path: '/#/p/cadora/settings', title: /项目设置$/ },
    ]
    try {
      for (const target of projectPages) {
        const header = await openPage(page, target)
        const standardDesktop = !mobile && !target.path.includes('/task/')
        await expect(header, target.path).toHaveCSS('height', standardDesktop ? '56px' : width === 768 ? '46px' : '48px')
        await expect(header).toHaveCSS('border-bottom-width', standardDesktop ? '1px' : '0px')
        if (mobile) await expect(header.getByRole('button', { name: /^返回/ })).toBeVisible()
        assert.ok(await header.evaluate(el => el.scrollWidth <= el.clientWidth), `${target.path}: header actions are not clipped`)
        if (target.path === '/#/spaces') {
          await expect(page.getByRole('main').locator('[aria-label="空间概况"]')).toBeVisible()
          await expectPageScroll(page)
        }
        if (target.path.endsWith('/settings')) {
          await expect(page.getByRole('tabpanel')).toBeVisible()
          await expectPageScroll(page)
        }
      }
    } finally {
      await page.close()
    }
  })
}
