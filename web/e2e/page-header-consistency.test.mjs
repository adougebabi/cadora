// cadora: T-613 C1 C2 C3 C4 C5 C6
// owner: T-1007 (Mobile 改版后手机页头档位改为 --ui-page-header-mobile-h token 值，旧 72px 断言已过期)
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
// PC (Cadora Channels): the 48px view header is titled with the view; the project column holds the entries.
const projectViews = [
  { path: '/#/p/cadora/group', title: /^项目群聊/, tab: /^项目群聊$/, entry: '项目群聊', ready: '[data-message-id]' },
  { path: '/#/p/cadora/group?tab=board', title: /^任务看板/, tab: /^任务看板/, entry: /^任务看板/, ready: '.board-card-list' },
  { path: '/#/p/cadora/knowledge', title: /^项目规范/, tab: /^项目知识/, entry: /^项目规范/, ready: 'main h2' },
  { path: '/#/p/cadora/automations', title: /^自动化/, tab: /^自动化$/, entry: '自动化', ready: '[aria-label="项目自动化"]' },
]
const projectEntries = page => page.getByRole('navigation', { name: '项目入口' })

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
// Cadora Mobile: one-line "← 项目 / 视图" header, so the h1 is the view's own name.
const mobileView = view => view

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
      { path: '/#/p/mist-tide/task/T-91021', title: mobile ? /T-91021$/ : /任务详情$/ },
      { path: '/#/spaces', title: /空间/ },
      { path: '/#/p/cadora/settings', title: /项目设置$/ },
    ]
    try {
      for (const target of projectPages) {
        const header = await openPage(page, target)
        const standardDesktop = !mobile
        const mobileHeaderHeight = standardDesktop ? undefined : await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-page-header-mobile-h').trim())
        await expect(header, target.path).toHaveCSS('height', standardDesktop ? '48px' : mobileHeaderHeight)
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
        const pick = ({ height, paddingLeft, paddingRight, borderWidth, titleSize }) => ({ height, paddingLeft, paddingRight, borderWidth, titleSize })
        assert.deepEqual(pick(await headerGeometry(header)), pick(geometry), view.path)
        if (mobile) {
          await expect(header.getByRole('button', { name: '返回工作台' })).toBeVisible()
          await expect(page.getByTestId('group-view-tabs')).toHaveCount(0)
        } else if (separateNavigation) {
          // 769–1023: the project column starts folded; the view header unfolds it.
          await expect(header.getByRole('button', { name: /^展开项目导航/ })).toBeVisible()
          await expect(page.locator(view.ready).first()).toBeAttached()
          await expectWithinViewport(header)
        } else {
          await expect(projectEntries(page).getByRole('link', { name: view.entry })).toHaveAttribute('aria-current', 'page')
        }
      }
      if (width === 900) {
        await page.getByRole('button', { name: /^展开项目导航/ }).click()
        await projectEntries(page).getByRole('link', { name: projectViews[1].entry }).click()
        await expect(page.getByRole('heading', { level: 1, name: projectViews[1].title })).toBeVisible()
      }
    } finally {
      await page.close()
    }
  })
}

test('390px: project views open from the project home and lead back to it', async () => {
  const page = await newPage(390, 844)
  try {
    await page.goto(new URL('/#/', base).href)
    const entries = projectEntries(page)
    for (const view of projectViews) {
      await entries.getByRole('link', { name: view.entry }).click()
      const header = page.getByRole('main').locator('header').filter({ has: page.getByRole('heading', { level: 1, name: view.title }) })
      await expect(header).toBeVisible()
      await header.getByRole('button', { name: '返回工作台' }).click()
      await expect(entries).toBeVisible()
    }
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
          await page.getByRole('button', { name: '返回工作台' }).click()
          await projectEntries(page).getByRole('link', { name: '自动化', exact: true }).click()
        } else {
          await projectEntries(page).getByRole('link', { name: '自动化', exact: true }).click()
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

for (const width of [390, 1280]) {
  test(`${width}px: admin pages (settings, project-settings, spaces) share shell geometry`, async () => {
    const page = await newPage(width, 844)
    const pages = [
      { path: '/#/settings', title: /设置$/ },
      { path: '/#/settings?section=engines', title: /设置$/ },
      { path: '/#/p/cadora/settings', title: /项目设置$/ },
      { path: '/#/spaces', title: /空间$/ },
    ]
    try {
      const boxes = []
      for (const target of pages) {
        await openPage(page, target)
        await expect(page.locator('[data-admin-layout]')).toBeVisible()
        if (width >= 1280) {
          await expect(page.locator('.frame-project')).toBeVisible()
          await expect(page.locator('.frame-history')).toBeVisible()
          const main = await page.getByRole('main').boundingBox()
          const nav = await page.getByRole('navigation', { name: '管理目录' }).boundingBox()
          const panel = await page.locator('[data-admin-panel]').boundingBox()
          assert.ok(main && nav && panel, `${target.path} renders directory and admin panel`)
          assert.ok(Math.abs(nav.y - panel.y) < 1, `${target.path} directory and panel align at top`)
          assert.ok(panel.x + panel.width <= main.x + main.width + 1, `${target.path} panel fits inside main`)
          boxes.push({ path: target.path, navOffset: nav.x - main.x, navW: nav.width, panelOffset: panel.x - main.x, panelW: panel.width })
          const railCheck = await page.evaluate(() => {
            const rail = document.querySelector('.frame-project')
            const scroller = document.querySelector('.frame-project-scroll')
            const history = document.querySelector('.frame-history')
            if (!rail || !scroller || !history) return null
            const railBox = rail.getBoundingClientRect()
            const histBox = history.getBoundingClientRect()
            return {
              overflowX: scroller.scrollWidth - scroller.clientWidth,
              historyBottomClipped: histBox.bottom > railBox.bottom + 1,
              historyHeight: histBox.height,
            }
          })
          assert.ok(railCheck, `${target.path} renders project column`)
          assert.ok(railCheck.overflowX <= 0, `${target.path} project rail has no horizontal scrollbar`)
          assert.equal(railCheck.historyBottomClipped, false, `${target.path} 历史任务 is not clipped`)
          assert.ok(railCheck.historyHeight >= 40, `${target.path} 历史任务 keeps full row height`)
        } else {
          const main = await page.getByRole('main').boundingBox()
          const tablist = await page.getByRole('tablist').boundingBox()
          const body = await page.locator('[data-admin-narrow]').boundingBox()
          assert.ok(main && tablist && body, `${target.path} renders narrow admin tabs and body`)
          const bodyStyle = await page.locator('[data-admin-narrow]').evaluate(el => ({
            pl: parseFloat(getComputedStyle(el).paddingLeft),
            pr: parseFloat(getComputedStyle(el).paddingRight),
          }))
          assert.ok(Math.abs(tablist.x - (body.x + bodyStyle.pl)) < 1, `${target.path} tablist left aligns with body gutter`)
          assert.ok(Math.abs((tablist.x + tablist.width) - (body.x + body.width - bodyStyle.pr)) < 1, `${target.path} tablist right aligns with body gutter`)
          boxes.push({ path: target.path, pl: bodyStyle.pl, pr: bodyStyle.pr })
        }
      }
      const [settingsBox, enginesBox, projectBox, spacesBox] = boxes
      if (width >= 1280) {
        assert.ok(Math.abs(spacesBox.navW - settingsBox.navW) < 1 && Math.abs(projectBox.navW - settingsBox.navW) < 1, 'admin directory width matches across all admin pages')
        assert.ok(Math.abs(enginesBox.navOffset - settingsBox.navOffset) < 1 && Math.abs(enginesBox.panelW - settingsBox.panelW) < 1, '/#/settings?section=engines matches /#/settings panel geometry')
        assert.ok(Math.abs(projectBox.navOffset - settingsBox.navOffset) < 1 && Math.abs(projectBox.panelW - settingsBox.panelW) < 1, '/#/p/cadora/settings matches /#/settings panel geometry')
        assert.ok(Math.abs(spacesBox.navOffset - settingsBox.navOffset) < 1 && Math.abs(spacesBox.panelW - settingsBox.panelW) < 1, '/#/spaces matches /#/settings panel geometry')
      } else {
        assert.equal(spacesBox.pl, settingsBox.pl)
        assert.equal(projectBox.pl, settingsBox.pl)
      }
    } finally {
      await page.close()
    }
  })
}
