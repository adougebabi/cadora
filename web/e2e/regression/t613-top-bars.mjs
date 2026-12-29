// cadora: T-613 C1
// cadora: T-613 C4
// Workbench and settings share a 48px top bar with a 1px divider.
// T-623 aligns the inbox with the project chat header.
// The settings underline tabs share the content cards' left/right edges, with one spacing step below.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const pages = [
  { name: '工作台', path: '/#/' },
  { name: '设置', path: '/#/settings' },
]

const browser = await chromium.launch()
try {
  for (const width of [375, 390, 500, 768]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
    const barFor = title => page.getByRole('main').locator('header').filter({
      has: page.getByRole('heading', { level: 1, name: title, exact: true }),
    })
    const measure = bar => bar.evaluate(el => {
      const style = getComputedStyle(el)
      const title = getComputedStyle(el.querySelector('h1'))
      return {
        height: el.getBoundingClientRect().height,
        divider: `${style.borderBottomWidth} ${style.borderBottomStyle}`,
        dividerColor: style.borderBottomColor,
        background: style.backgroundColor,
        gutters: `${style.paddingLeft} ${style.paddingRight}`,
        titleSize: title.fontSize,
        titleWeight: title.fontWeight,
      }
    })

    const bars = []
    for (const target of pages) {
      await page.goto(`${base}${target.path}`)
      const bar = barFor(target.name)
      await expect(bar, `${width}px ${target.name}`).toBeVisible()
      bars.push({ name: target.name, ...await measure(bar) })
    }

    // The workbench search mode swaps the right slot for a field and a cancel button.
    await page.goto(`${base}/#/`)
    const workbench = barFor('工作台')
    await expect(workbench).toBeVisible()
    const trigger = workbench.getByRole('button', { name: /操作|搜索/ }).first()
    const opensMenu = (await trigger.getAttribute('aria-haspopup')) !== null
    await trigger.click()
    if (opensMenu) await page.getByRole('menuitem', { name: '搜索' }).click()
    await expect(workbench.getByRole('searchbox')).toBeVisible()
    bars.push({ name: '工作台搜索中', ...await measure(workbench) })

    for (const bar of bars) {
      assert.equal(bar.height, 48, `${width}px ${bar.name}: phone top bar sits on the 48px step`)
      assert.equal(bar.divider, '1px solid', `${width}px ${bar.name}: 1px divider under the top bar`)
    }
    const [reference, ...others] = bars
    for (const bar of others) {
      const { name, ...rest } = bar
      const { name: _, ...expected } = reference
      assert.deepEqual(rest, expected, `${width}px ${name} top bar matches the workbench`)
    }

    await page.goto(`${base}/#/p/cadora/group`)
    const group = barFor('cadora · 项目组')
    await expect(group).toBeVisible()
    const groupGeometry = await measure(group)
    await page.goto(`${base}/#/inbox`)
    const inbox = barFor('公共收件箱')
    await expect(inbox).toBeVisible()
    assert.deepEqual(await measure(inbox), groupGeometry, `${width}px: inbox top bar matches the project chat`)

    // C4: settings tabs share the content edges, no doubled spacing under the underline.
    await page.goto(`${base}/#/settings`)
    const tablist = page.getByRole('tablist', { name: '全局设置' })
    const firstCard = page.getByRole('tabpanel').locator('section').filter({ has: page.getByRole('heading', { name: '外观主题' }) })
    await expect(firstCard).toBeVisible()
    const tabs = await tablist.boundingBox()
    const card = await firstCard.boundingBox()
    assert.ok(Math.abs(tabs.x - card.x) < 1, `${width}px: settings tabs start at the card's left edge (${tabs.x} vs ${card.x})`)
    assert.ok(Math.abs(tabs.x + tabs.width - card.x - card.width) < 1,
      `${width}px: settings tabs end at the card's right edge (${tabs.x + tabs.width} vs ${card.x + card.width})`)
    const gap = card.y - (tabs.y + tabs.height)
    assert.ok(gap >= 0 && gap <= 13, `${width}px: one spacing step between tabs and content, got ${gap}px`)
    await page.close()
  }

  // C4 on PC widths too.
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/settings`)
    const tablist = page.getByRole('tablist', { name: '全局设置' })
    const firstCard = page.getByRole('tabpanel').locator('section').filter({ has: page.getByRole('heading', { name: '外观主题' }) })
    await expect(firstCard).toBeVisible()
    const tabs = await tablist.boundingBox()
    const card = await firstCard.boundingBox()
    assert.ok(Math.abs(tabs.x - card.x) < 1 && Math.abs(tabs.x + tabs.width - card.x - card.width) < 1, `${width}px: tabs and card share edges`)
    const gap = card.y - (tabs.y + tabs.height)
    assert.ok(gap >= 0 && gap <= 13, `${width}px: one spacing step between tabs and content, got ${gap}px`)
    await page.close()
  }
  console.log('ok t613-top-bars')
} finally {
  await browser.close()
}
