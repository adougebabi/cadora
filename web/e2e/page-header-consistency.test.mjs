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
  { path: '/#/inbox', title: /^收件箱$/ },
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

// Phone project views title the header with the project name; the view is the selected tab under it.
const mobileView = view => ({ ...view, title: /^cadora$/ })

async function openPage(page, { path, title }) {
  await page.goto(new URL(path, base).href)
  const main = page.getByRole('main')
  const header = main.locator('header').filter({ has: page.getByRole('heading', { level: 1, name: title }) })
  await expect(header).toBeVisible({ timeout: 15_000 })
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
          // Cadora Iris: 工作台 and 收件箱 are top-level tab pages without a back arrow; 设置 has one.
          const back = header.getByRole('button', { name: '返回', exact: true })
          await expect(back).toHaveCount(index === 2 ? 1 : 0)
          if (index === 2) await expect(back).toHaveText('')
          const actionName = ['搜索', '全部已读'][index]
          if (actionName) {
            const action = header.getByRole('button', { name: actionName, exact: true })
            await expect(action).toBeVisible()
            // One 34px icon button (design 项目页头 bar-actions) inside the 72px bar.
            assert.equal((await action.boundingBox()).height, 34)
          }
          // Workbench: search (+ the 新建项目 link). Inbox: mark read. Settings: back + scope switch.
          await expect(header.getByRole('button')).toHaveCount(index === 2 ? 2 : 1)
        }
        if (index === 1) {
          const firstFilter = page.getByRole('tab', { name: /^待处理/ }).first()
          const firstCard = page.getByRole('region', { name: /^等你拍板/ }).getByRole('listitem').first()
          await expect(firstCard).toBeVisible()
          const filter = await firstFilter.boundingBox()
          const heading = { x: await page.getByRole('heading', { name: /^等你拍板/ }).evaluate(el => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft)) }
          const row = await header.boundingBox()
          // Cadora Iris 收件箱: tabs and group titles share the 20px text gutter; cards sit 8px wider.
          assert.ok(Math.abs(filter.x - heading.x) < 1, 'inbox filters and group titles share the left gutter')
          assert.ok(filter.y >= row.y + row.height, 'inbox filters sit below the title row')
          await expectPageScroll(page)
        }
        assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth))
      }

      // Cadora Iris 页头: 72px on phones (88px on PC), one 1px divider. Top-level pages use the 24px title, pages
      // with a back arrow the 17px one, so only the bar itself is shared.
      const bar = ({ height, borderWidth, borderStyle }) => ({ height, borderWidth, borderStyle })
      const [reference, ...others] = headers
      assert.equal(reference.height, mobile ? 72 : 88)
      assert.equal(reference.paddingLeft, mobile ? '20px' : '32px')
      assert.equal(reference.paddingRight, mobile ? '16px' : '32px')
      assert.equal(reference.borderWidth, '1px')
      assert.equal(reference.borderStyle, 'solid')
      for (const header of others) assert.deepEqual(bar(header), bar(reference))

      const firstCard = page.getByRole('tabpanel').locator('section').filter({
        has: page.getByRole('heading', { name: /^(界面主题|外观)$/ }),
      })
      await expect(firstCard).toBeVisible()
      if (width >= 1280) {
        // Cadora Iris: wide screens trade the tabs for the admin directory card beside the content panel.
        const directory = page.getByRole('navigation', { name: '管理目录' })
        await expect(directory.getByRole('link', { name: '通用与外观' })).toHaveAttribute('aria-current', 'page')
        await expect(page.getByRole('tablist', { name: '全局设置' })).toHaveCount(0)
        const nav = await directory.boundingBox()
        const panel = await page.locator('[data-admin-panel]').boundingBox()
        assert.ok(Math.abs(nav.y - panel.y) < 1, 'directory and panel share their top edge')
        assert.ok(panel.x > nav.x + nav.width, 'panel sits beside the directory')
        return
      }
      const tablist = page.getByRole('tablist', { name: '全局设置' })
      const tab = await tablist.boundingBox()
      const card = await firstCard.boundingBox()
      assert.ok(Math.abs(tab.x - card.x) < 1, 'tab and card left edges')
      assert.ok(Math.abs(tab.x + tab.width - card.x - card.width) < 1, 'tab and card right edges')
      // Cadora Iris 通用与外观 (phone): the first section title sits 25px under the tab row.
      assert.ok(card.y - (tab.y + tab.height) <= 29, 'one section gap below the tab underline')
    } finally {
      await page.close()
    }
  })
}

test('390px: workbench search, mark read, and return links work', async () => {
  const page = await newPage(390, 844)
  try {
    const workbench = await openPage(page, pages[0])
    // Cadora Iris: search and 新建项目 sit in the bar as icons; there is no 操作 menu.
    await expect(workbench.getByRole('link', { name: '新建项目' })).toBeVisible()
    await workbench.getByRole('button', { name: '搜索', exact: true }).evaluate(button => button.click())
    // Cadora Iris 搜索项目与消息 (F 17): the search opens in a sheet and leaves the bar as it is.
    const search = page.getByRole('dialog', { name: '搜索项目与消息' }).getByRole('searchbox', { name: '搜索项目或消息' })
    await expect(search).toBeVisible()
    await search.dispatchEvent('keydown', { key: 'Escape', bubbles: true })
    await expect(search).toHaveCount(0)
    await expect(workbench.getByRole('button', { name: '搜索', exact: true })).toBeVisible()
    assert.equal((await workbench.boundingBox()).height, 72)

    const inbox = await openPage(page, pages[1])
    const markRead = inbox.getByRole('button', { name: '全部已读', exact: true })
    await expect(markRead).toBeEnabled()
    await markRead.evaluate(button => button.click())
    await expect(markRead).toBeDisabled()
    await expect(markRead).toHaveAttribute('aria-busy', 'false')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '工作台' }).evaluate(link => link.click())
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
      mobile ? mobileView(projectViews[0]) : projectViews[0],
      mobile ? mobileView(projectViews[3]) : projectViews[3],
      { path: '/#/p/mist-tide/task/T-91021', title: /任务详情$/ },
      { path: '/#/spaces', title: /空间/ },
      { path: '/#/p/cadora/settings', title: /项目设置$/ },
    ]
    try {
      for (const target of projectPages) {
        const header = await openPage(page, target)
        const standardDesktop = !mobile
        await expect(header, target.path).toHaveCSS('height', standardDesktop ? '88px' : '72px')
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
        const header = await openPage(page, mobile ? mobileView(view) : view)
        // Every phone view shares the project-name title: wait for this view's tab before measuring.
        if (mobile) await expect(page.getByTestId('group-view-tabs').getByRole('tab', { selected: true })).toHaveAccessibleName(view.tab)
        const pick = ({ height, paddingLeft, paddingRight, borderWidth, titleSize }) => ({ height, paddingLeft, paddingRight, borderWidth, titleSize })
        assert.deepEqual(pick(await headerGeometry(header)), pick(geometry), view.path)
        if (mobile) {
          await expect(header.locator('h1')).toHaveCSS('font-size', '17px')
          await expectWithinViewport(page.getByTestId('group-view-tabs'))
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
            // Knowledge and automations may fit without scrolling; whatever scrolls is main.
            if (view === projectViews[2] || view === projectViews[3]) {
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

test('390px: project views switch from the tab row under the header', async () => {
  const page = await newPage(390, 844)
  try {
    const header = await openPage(page, mobileView(projectViews[0]))
    await expect(header.getByTestId('group-view-switcher')).toHaveCount(0)
    const tabs = page.getByTestId('group-view-tabs')
    await expect(tabs.getByRole('tab')).toHaveCount(projectViews.length)
    // Equal columns across the row (Cadora Iris), each at least the touch size.
    const widths = await tabs.getByRole('tab').evaluateAll(items => items.map(item => item.getBoundingClientRect().width))
    assert.ok(Math.max(...widths) - Math.min(...widths) < 1, `tab widths ${widths}`)
    for (const tab of await tabs.getByRole('tab').all()) assert.ok((await tab.boundingBox()).height >= 44)
    await expect(tabs.getByRole('tab', { name: projectViews[0].tab })).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.getByRole('tab', { name: /^任务看板 \d+$/ })).toBeVisible()
    await tabs.getByRole('tab', { name: /^项目知识/ }).evaluate(tab => tab.click())
    await expect(page).toHaveURL(new URL(projectViews[2].path, base).href)
    await expect(tabs.getByRole('tab', { name: /^项目知识/ })).toHaveAttribute('aria-selected', 'true')
    await tabs.getByRole('tab', { name: /^项目知识/ }).dispatchEvent('keydown', { key: 'End' })
    await expect(page).toHaveURL(new URL(projectViews[3].path, base).href)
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
        await openPage(page, width <= 768 ? mobileView(view) : view)
        if (width <= 768) {
          await page.getByTestId('group-view-tabs').getByRole('tab', { name: '自动化', exact: true }).click()
        } else {
          await page.getByRole('tablist', { name: '项目导航' }).getByRole('tab', { name: '自动化', exact: true }).click()
        }
        await expect(page).toHaveURL(new URL(automations.path, base).href)
      }
      const list = page.getByLabel('项目自动化', { exact: true })
      const rows = list.locator('[data-automation]')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(1)).toContainText('每周复盘')
      await expect(rows.nth(2)).toContainText('系统巡检')
      await expect(rows.nth(2)).toContainText('不可停用')
      const daily = rows.filter({ hasText: '每日进度汇报' })
      const control = daily.getByRole('switch', { name: '每日进度汇报启停' })
      const nextRun = daily.locator('time').last()
      const scheduled = await nextRun.textContent()
      await control.click()
      await expect(control).toHaveAttribute('aria-checked', 'false')
      await expect(daily.getByText('已停用', { exact: true })).toBeVisible()
      await control.click()
      await expect(control).toHaveAttribute('aria-checked', 'true')
      await expect(nextRun).toHaveText(scheduled)
      await expectPageScroll(page)
    } finally {
      await page.close()
    }
  })
}

test('390px: knowledge refresh on the sync line announces when refreshing', async () => {
  const page = await newPage(390, 844)
  try {
    await openPage(page, mobileView(projectViews[2]))
    // Cadora Iris: the phone header keeps 成员与动态 and 设置; refreshing stays on the .cadora/ sync line.
    const refresh = page.getByRole('main').getByRole('button', { name: '刷新知识', exact: true })
    await expect(refresh).toBeEnabled()
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await refresh.evaluate(button => button.click())
    await page.clock.runFor(30)
    await expect(refresh).toHaveAttribute('aria-busy', 'true')
    await page.clock.runFor(300)
    await expect(refresh).toBeEnabled()
  } finally {
    await page.close()
  }
})
