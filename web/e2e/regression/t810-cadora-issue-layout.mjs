// cadora: T-810 C5
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect as baseExpect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'

const require = createRequire(import.meta.url)
const evidenceDir = process.env.CADORA_EVIDENCE_DIR
const launch = require(evidenceDir ? resolve(evidenceDir, 'browser.cjs') : '../../../internal/space/browser.cjs')
const expect = baseExpect.configure({ timeout: 15000 })
const { base, close } = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
let browser
let page

const url = (project, scenario) => `${base}/#/p/${project}/settings?tab=feedback${scenario ? `&mock-scenario=${scenario}` : ''}`
const tabs = {
  phone: ['成员', '流程策略', '仓库接入', '额度用量', '反馈'],
  desktop: [/^成员与 Bot/, '流程与策略', /^仓库与接入检查/, '额度与用量', '问题反馈'],
  directory: ['成员与 Bot', '流程与策略', '仓库与接入', '额度与用量', '问题反馈'],
}
const values = ['members', 'workflow', 'repository', 'quota', 'feedback']
const heights = { 375: 812, 768: 1024, 1280: 900 }

async function assertFits(page, width, where) {
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main')
    const doc = document.scrollingElement
    // Scrolled or hidden content inside its own clipping container does not widen the page.
    const outside = [...main.querySelectorAll('[data-panel-section] *')].filter(el => {
      const rect = el.getBoundingClientRect()
      return rect.width > 1 && (rect.right > innerWidth + 1 || rect.left < -1)
    }).map(el => el.outerHTML.slice(0, 120))
    return { doc: doc.scrollWidth - doc.clientWidth, main: main.scrollWidth - main.clientWidth, outside }
  })
  assert.ok(overflow.doc <= 0 && overflow.main <= 0 && !overflow.outside.length, `C5: ${width}px ${where} 横向溢出 ${JSON.stringify(overflow)}`)
}

const pages = []
async function check(width) {
  const page = await browser.newPage({ viewport: { width, height: heights[width] }, hasTouch: width <= 768 })
  page.setDefaultTimeout(15000)
  pages.push(page)
  for (const scenario of ['', 'issue-sync-failed', 'issue-unconfigured', 'issue-empty']) {
    // A new document per scenario: the mock reads it when the page loads.
    await page.goto('about:blank')
    await page.goto(url('mist-tide', scenario))
    await expect(page.getByRole('heading', { name: '问题反馈', exact: true }), `C5: ${width}px 应打开问题反馈`).toBeVisible()
    const toggles = page.getByRole('button', { name: /的全文$/ })
    for (let i = 0; i < await toggles.count(); i++) await toggles.nth(i).click()
    if (scenario !== 'issue-empty') await expect(page.locator('[data-issue-body]').first()).toBeVisible()
    await assertFits(page, width, scenario || '列表')
    // Issues are told apart by space, not by a line under each one (UI spec U-02).
    const rows = await page.locator('main li[data-issue-id]').evaluateAll(list => list.map(el => {
      const { top, bottom } = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return { top, bottom, line: parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth) }
    }))
    assert.ok(rows.every((row, i) => row.line === 0 && (!i || row.top - rows[i - 1].bottom >= 24)), `C6: ${width}px 列表项应以留白区分，不逐项画线 ${JSON.stringify(rows)}`)
    // Buttons of a failed record stay on one line, unwrapped.
    for (const group of await page.getByRole('group', { name: '失败记录操作' }).all()) {
      const boxes = await group.locator('[data-button-variant]').evaluateAll(list => list.map(el => {
        const { top, height, right } = el.getBoundingClientRect()
        return { top, height, right, limit: el.parentElement.getBoundingClientRect().right }
      }))
      assert.ok(boxes.length >= 2 && boxes.every(box => Math.abs(box.top - boxes[0].top) < 1 && Math.abs(box.height - boxes[0].height) < 1 && box.right <= box.limit + 1),
        `C5: ${width}px 失败记录的按钮应在同一行 ${JSON.stringify(boxes)}`)
    }
  }

  await page.goto('about:blank')
  await page.goto(url('mist-tide'))
  const wide = width >= 1280
  const items = wide
    ? page.getByRole('navigation', { name: '管理目录' }).locator('a[href*="/p/mist-tide/settings"]')
    : page.locator('main [role=tablist]').first().getByRole('tab')
  await expect(items, `C5: ${width}px 应有五个页签，原有四个顺序不变`).toHaveText(wide ? tabs.directory : width < 769 ? tabs.phone : tabs.desktop)
  for (const index of [4, 0, 1, 2, 3, 4]) {
    const item = items.nth(index)
    const hit = await item.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const inside = rect.left >= 0 && rect.right <= innerWidth
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      // The whole hit area counts, including the transparent part around the text.
      const points = [-1, 1].map(side => document.elementFromPoint(rect.left + rect.width / 2 + side * 21, rect.top + rect.height / 2))
      return { inside, hit: el.contains(top), area: points.every(point => el.contains(point)), rect: rect.toJSON() }
    })
    assert.ok(hit.inside && hit.hit && hit.area, `C5: ${width}px 第 ${index + 1} 个页签应完整可点 ${JSON.stringify(hit)}`)
    await item.click()
    await expect(item).toHaveAttribute(wide ? 'aria-current' : 'aria-selected', wide ? 'page' : 'true')
    await expect.poll(() => new URL(page.url().replace('/#/', '/')).searchParams.get('tab') ?? 'members').toBe(values[index])
    await expect(page.locator('main [data-slot="tabs-content"]:visible')).toHaveCount(1)
  }
}

try {
  browser = await launch()
  // The widths are independent, so they run side by side.
  await Promise.all([375, 768, 1280].map(width => check(width).catch(error => {
    page ??= pages.find(item => item.viewportSize()?.width === width)
    throw error
  })))
  console.log('C5 通过')
} catch (error) {
  const main = await page?.locator('main').innerText({ timeout: 1000 }).catch(() => '（没有 main）')
  console.error(`失败时的地址：${page?.url()}
失败时的页面内容：
${main?.slice(0, 2000)}`)
  throw error
} finally {
  try {
    await browser?.close()
  } finally {
    close()
  }
}
