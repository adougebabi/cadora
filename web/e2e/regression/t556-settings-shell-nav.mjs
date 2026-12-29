// cadora: T-556 C5
// Guard: the global settings shell (single header + one row of 4 tabs) leaves the rest of the app alone.
// Desktop: the Cadora main sidebar stays on group chat, board, task detail and settings; settings adds no
// second-level navigation; the sidebar's settings entry and project entry round-trip between pages.
// Phone: group chat, board and task detail keep a single vertical scroller (layout <main>, or the chat list) and no horizontal overflow.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const pages = [
  { name: 'group', path: '/#/p/cadora/group', ready: '[data-message-id]', nav: '项目导航' },
  { name: 'board', path: '/#/p/mist-tide/group?tab=board', ready: 'main :text("进行中")', nav: '项目导航' },
  { name: 'task', path: '/#/p/mist-tide/task/T-91021', ready: 'nav[aria-label="任务导航"]', nav: '任务导航' },
]

const layout = page => page.evaluate(() => ({
  scrollers: [...document.querySelectorAll('body *')].filter(el => {
    const style = getComputedStyle(el)
    return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0
  }).map(el => el.tagName.toLowerCase()),
  overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
}))

const browser = await chromium.launch()
try {
  const desk = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  for (const p of pages) {
    await desk.goto(base + p.path)
    await desk.locator(p.ready).first().waitFor({ state: 'visible', timeout: 15000 })
    assert.ok(await desk.locator('.rail-sidebar').isVisible(), `main sidebar visible on ${p.name}`)
    assert.ok(await desk.locator(`nav[aria-label="${p.nav}"]`).first().isVisible(), `${p.nav} kept on ${p.name}`)
    assert.equal((await layout(desk)).overflowX, false, `no horizontal overflow on ${p.name} at 1280`)
  }

  // Sidebar → settings: the same main sidebar, one tab row, no settings sub-navigation.
  await desk.goto(base + pages[0].path)
  await desk.locator(pages[0].ready).first().waitFor({ state: 'visible', timeout: 15000 })
  await desk.locator('.rail-sidebar a[href$="#/settings"]').first().click()
  await desk.getByRole('tablist', { name: '全局设置' }).waitFor({ state: 'visible', timeout: 15000 })
  assert.match(desk.url(), /#\/settings/, 'sidebar settings entry opens global settings')
  assert.ok(await desk.locator('.rail-sidebar').isVisible(), 'main sidebar kept on settings')
  const tabs = await desk.getByRole('tablist', { name: '全局设置' }).getByRole('tab').allInnerTexts()
  assert.deepEqual(tabs.map(t => t.trim()), ['通用与外观', '引擎', '模型档位', '项目'], 'four settings tabs')
  const extraNav = await desk.evaluate(() => [...document.querySelectorAll('nav, aside')]
    .filter(el => !el.closest('.rail-sidebar') && el.getBoundingClientRect().width > 0).length)
  assert.equal(extraNav, 0, 'no second-level settings sidebar next to the main sidebar')

  // Sidebar → project group chat still works from settings.
  await desk.locator('.rail-sidebar a[href$="#/p/cadora/group"]').first().click()
  await desk.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
  assert.match(desk.url(), /#\/p\/cadora\/group/, 'sidebar project group entry returns to group chat')
  await desk.close()

  const phone = await browser.newPage({ viewport: { width: 375, height: 812 } })
  for (const p of pages) {
    await phone.goto(base + p.path)
    await phone.locator(p.name === 'task' ? 'main' : p.ready).first().waitFor({ state: 'visible', timeout: 15000 })
    await phone.waitForTimeout(300)
    const { scrollers, overflowX } = await layout(phone)
    assert.ok(scrollers.length <= 1, `${p.name} at 375 has a single vertical scroller: ${scrollers}`)
    assert.equal(overflowX, false, `no horizontal overflow on ${p.name} at 375`)
  }
  await phone.close()
} finally {
  await browser.close()
}
