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
const projectViews = [
  { path: '/#/p/cadora/group', title: /项目组$/, tab: /^项目群聊$/, ready: '[data-message-id]' },
  { path: '/#/p/cadora/group?tab=board', title: /(?:任务看板|看板(?: \(\d+\))?)$/, tab: /^任务看板/, ready: '.board-card-list' },
  { path: '/#/p/cadora/knowledge', title: /项目知识$/, tab: /^项目知识/, ready: 'main h2' },
  { path: '/#/p/cadora/automations', title: /自动化$/, tab: /^自动化$/, ready: '[aria-label="项目自动化"]' },
]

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

async function expectWithinViewport(locator) {
  const box = await locator.boundingBox()
  const viewport = locator.page().viewportSize()
  assert.ok(box && box.width > 0 && box.height > 0 &&
    box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
  'the entire control fits in the initial viewport')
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

for (const width of [375, 390, 500, 768, 1024, 1280, 1440]) {
  test(`${width}px: consistent page headers and aligned settings tabs`, async () => {
    const mobile = width <= 768
    const page = await newPage(width)
    try {
      const headers = []
      for (const [index, target] of pages.entries()) {
        const header = await openPage(page, target)
        const geometry = await headerGeometry(header)
        headers.push(geometry)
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
      projectViews[0],
      projectViews[3],
      { path: '/#/p/mist-tide/task/T-91021', title: /任务详情$/ },
      { path: '/#/spaces', title: /空间/ },
      { path: '/#/p/cadora/settings', title: /项目设置$/ },
    ]
    try {
      for (const target of projectPages) {
        const header = await openPage(page, target)
        const standardDesktop = !mobile
        await expect(header, target.path).toHaveCSS('height', standardDesktop ? '56px' : '48px')
        await expect(header).toHaveCSS('border-bottom-width', '1px')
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

for (const width of [390, 500, 768, 769, 900, 1023, 1024, 1280, 1440]) {
  test(`${width}px: project views share header dimensions and keep navigation accessible`, async () => {
    const page = await newPage(width, 844)
    const mobile = width <= 768
    const separateNavigation = !mobile && width < 1024
    try {
      const reference = await openPage(page, { path: '/#/p/cadora/pm', title: /PM 直连$/ })
      const geometry = await headerGeometry(reference)
      for (const view of projectViews) {
        const header = await openPage(page, view)
        assert.deepEqual(await headerGeometry(header), geometry, view.path)
        if (mobile) {
          await expect(header.locator('h1')).toHaveCSS('font-size', '16px')
          await expectWithinViewport(header.getByTestId('group-view-switcher'))
        } else {
          const navigation = page.getByRole('tablist', { name: '项目导航' })
          const section = separateNavigation ? page.locator('header + [data-sub-header-bar]') : header
          await expect(section.getByRole('tablist', { name: '项目导航' })).toBeVisible()
          await expect(navigation.getByRole('tab', { name: view.tab })).toHaveAttribute('aria-selected', 'true')
          if (separateNavigation) {
            await expect(page.locator(view.ready).first()).toBeAttached()
            await expectWithinViewport(header)
            const bounds = await navigation.locator('..').boundingBox()
            for (const tab of await navigation.getByRole('tab').all()) {
              await expectWithinViewport(tab)
              const box = await tab.boundingBox()
              assert.ok(box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width)
            }
            const layout = await page.getByRole('main').evaluate(main => ({
              overflow: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
              scrollers: [main, ...main.querySelectorAll('*')].filter(element =>
                element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1 &&
                /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)).map(element => element === main ? 'main' : element.id),
            }))
            assert.ok(layout.overflow <= 0, `${view.path} fits the viewport`)
            const expected = view === projectViews[0] ? ['group-chat-scroll'] : ['main']
            if (view === projectViews[3]) {
              assert.ok(layout.scrollers.every(id => id === 'main'), view.path)
            } else {
              assert.deepEqual(layout.scrollers, expected, view.path)
            }
          }
        }
      }
      if (width === 900) {
        const navigation = page.getByRole('tablist', { name: '项目导航' })
        await navigation.getByRole('tab', { name: projectViews[0].tab }).evaluate(tab => tab.click())
        await expect(page.getByRole('heading', { level: 1, name: projectViews[0].title })).toBeVisible()
        await navigation.getByRole('tab', { name: projectViews[0].tab }).evaluate(tab => {
          tab.focus()
          tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        })
        await expect(page.getByRole('heading', { level: 1, name: projectViews[1].title })).toBeVisible()
        await navigation.getByRole('tab', { name: projectViews[1].tab }).dispatchEvent('keydown', { key: 'End' })
        await expect(page.getByRole('heading', { level: 1, name: projectViews[3].title })).toBeVisible()
      }
    } finally {
      await page.close()
    }
  })
}

test('390px: project view switcher keeps its surface clear and shows keyboard focus', async () => {
  const page = await newPage(390, 844)
  const transparent = 'rgba(0, 0, 0, 0)'
  try {
    await openPage(page, projectViews[1])
    const header = page.getByTestId('group-bar')
    const trigger = header.getByTestId('group-view-switcher')
    await trigger.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, bubbles: true })
    await expect(trigger).toHaveAttribute('data-touch-pressed', '')
    await expect(trigger).toHaveCSS('background-color', transparent)
    await expect(header.locator('h1 span')).toHaveCSS('opacity', '0.6')
    await trigger.dispatchEvent('pointercancel', { pointerType: 'touch', isPrimary: true, bubbles: true })
    await expect(header.locator('h1 span')).toHaveCSS('opacity', '1')

    await trigger.focus()
    await trigger.dispatchEvent('keydown', { key: 'ArrowDown', bubbles: true })

    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    await expect(trigger).toHaveCSS('background-color', transparent)
    const board = menu.getByRole('menuitemradio', { name: /任务看板/ })
    await expect(board).toHaveAttribute('aria-checked', 'true')
    await expect(board).toHaveCSS('background-color', transparent)
    await expect(board.locator('[data-slot="dropdown-menu-radio-item-indicator"] svg')).toBeVisible()

    const chat = menu.getByRole('menuitemradio', { name: '群聊' })
    await chat.focus()
    await expect(chat).toHaveCSS('background-color', transparent)
    await expect(chat).toHaveCSS('outline-style', 'solid')
    await expect(chat).toHaveCSS('outline-width', '2px')
    await chat.evaluate(item => item.click())
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(header.getByRole('heading', { name: projectViews[0].title })).toBeVisible()
  } finally {
    await page.close()
  }
})

test('390px: group chat uses the title menu as its only project view switcher', async () => {
  const page = await newPage(390, 844)
  try {
    const header = await openPage(page, projectViews[0])
    const switcher = header.getByTestId('group-view-switcher')
    await expect(header.locator('[data-mobile-header-actions]').getByRole('button')).toHaveCount(1)
    await expect(header.getByRole('button', { name: '更多' })).toBeVisible()
    await switcher.evaluate(button => button.click())
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitemradio')).toHaveCount(projectViews.length)
    await expect(menu.getByRole('menuitemradio', { name: /^任务看板 \d+$/ })).toBeVisible()
    await menu.getByRole('menuitemradio', { name: /^项目知识 待审$/ }).evaluate(item => item.click())
    await expect(page.getByTestId('group-bar').getByRole('heading', { name: projectViews[2].title })).toBeVisible()
  } finally {
    await page.close()
  }
})

for (const width of [390, 768, 1280]) {
  test(`${width}px: project navigation leads to automations and the schedule follows the switch`, async () => {
    const page = await newPage(width, 844)
    const automations = projectViews[3]
    try {
      for (const view of projectViews.slice(0, 3)) {
        const header = await openPage(page, view)
        if (width <= 768) {
          await header.getByTestId('group-view-switcher').click()
          await page.getByRole('menuitemradio', { name: '自动化', exact: true }).click()
        } else {
          await page.getByRole('tablist', { name: '项目导航' }).getByRole('tab', { name: '自动化', exact: true }).click()
        }
        await expect(page).toHaveURL(new URL(automations.path, base).href)
      }
      const list = page.getByLabel('项目自动化', { exact: true })
      const rows = width <= 768 ? list.getByRole('listitem') : list.locator('tbody tr')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(1)).toContainText('每周复盘')
      await expect(rows.nth(1)).toContainText('未知')
      await expect(rows.nth(2)).toContainText('系统巡检')
      await expect(rows.nth(2)).toContainText('不可停用')
      const daily = rows.filter({ hasText: '每日进度汇报' })
      const control = daily.getByRole('switch', { name: '每日进度汇报启停' })
      const nextRun = daily.locator('time').last()
      const scheduled = await nextRun.textContent()
      await control.click()
      await expect(control).toHaveAttribute('aria-checked', 'false')
      await expect(daily.getByText('停用', { exact: true })).toHaveCount(2)
      await control.click()
      await expect(control).toHaveAttribute('aria-checked', 'true')
      await expect(daily.getByText('启用', { exact: true })).toBeVisible()
      await expect(nextRun).toHaveText(scheduled)
      await expectPageScroll(page)
    } finally {
      await page.close()
    }
  })
}

test('390px: knowledge refresh stays transparent and announces when refreshing', async () => {
  const page = await newPage(390, 844)
  try {
    const header = await openPage(page, projectViews[2])
    const refresh = header.getByRole('button', { name: '刷新知识', exact: true })
    const transparent = 'rgba(0, 0, 0, 0)'
    await expect(refresh).toBeEnabled()
    await expect(refresh).toHaveCSS('background-color', transparent)
    await refresh.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, bubbles: true })
    await expect(refresh).toHaveAttribute('data-touch-pressed', '')
    await expect(refresh).toHaveCSS('background-color', transparent)
    await refresh.dispatchEvent('pointercancel', { pointerType: 'touch', isPrimary: true, bubbles: true })

    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await refresh.evaluate(button => button.click())
    await page.clock.runFor(30)
    const busy = header.getByRole('button', { name: '正在刷新知识' })
    await expect(busy).toHaveAttribute('aria-busy', 'true')
    await expect(busy).toHaveCSS('background-color', transparent)
    await page.clock.runFor(300)
    await expect(refresh).toBeEnabled()
  } finally {
    await page.close()
  }
})
