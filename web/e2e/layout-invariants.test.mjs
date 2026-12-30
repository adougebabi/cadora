// Verifies adaptive layout invariants (no horizontal overflow, single vertical scroller, mobile tabbar clearance)
// across standard viewports (375, 768, 1024, 1280, 1440).
// Build with VITE_DATA=mock in web, then run: node --test web/e2e/layout-invariants.test.mjs
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { registerInboxAndBoardRules } from './regression/t703-rule-coverage.mjs'
import { previewBase } from './preview-base.mjs'

let preview
let base

const VIEWPORTS = [375, 768, 1024, 1280, 1440]
const ROUTES = [
  { path: '/', ready: 'main header h1' },
  { path: '/#/inbox', ready: '.inbox-filters' },
  { path: '/#/settings', ready: '[role="tabpanel"]' },
  { path: '/#/settings?section=feedback', ready: '[data-issue-status]' },
  { path: '/#/settings/feedback/github', ready: '[data-panel-section] a[href*="github.com"]' },
  { path: '/#/spaces', ready: '[aria-label="空间概况"]' },
  { path: '/#/p/cadora/group', ready: '[data-message-id]' },
  { path: '/#/p/cadora/automations', ready: '[aria-label="项目自动化"]' },
  { path: '/#/p/cadora/pm', ready: '[data-message-id]' },
  { path: '/#/p/mist-tide/group?tab=board', ready: '.board-card-list' },
  { path: '/#/p/mist-tide/task/T-91021', ready: 'main header h1' },
  { path: '/#/p/cadora/settings', ready: '[role="tabpanel"]' },
]

// Spaces and a project's settings are scopes of 设置, so they keep the bottom bar.
const PRIMARY_ROUTES = ['/', '/#/inbox', '/#/settings', '/#/settings?section=feedback', '/#/settings/feedback/github', '/#/spaces', '/#/p/cadora/settings']
const SECONDARY_ROUTES = [
  '/#/p/cadora/pm',
  '/#/p/cadora/group',
  '/#/p/cadora/automations',
  '/#/p/mist-tide/task/T-91021',
]

let browser
before(async () => {
  preview = await previewBase(process.env.BASE_URL_PREVIEW, 4174)
  base = preview.base
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  preview?.close()
})

async function newPage(width, height = 900) {
  const page = await browser.newPage({
    baseURL: base,
    viewport: { width, height },
    hasTouch: width <= 768,
    serviceWorkers: 'block',
  })
  return page
}

registerInboxAndBoardRules(newPage)

async function gotoReady(page, route) {
  await page.goto(new URL(route.path, base).href)
  await expectReady(page.getByRole('main'), route, 'main')
  await expectReady(page.locator(route.ready).first(), route, route.ready)
}

// Under node --test, Playwright drops expect's custom message, so name the route and element here.
async function expectReady(locator, route, name) {
  try {
    await expect(locator).toBeVisible({ timeout: 15_000 })
  } catch (error) {
    throw new Error(`${route.path}: expected ${name} to render\n${error.message}`, { cause: error })
  }
}

test('web-layout-no-horizontal-overflow across 5 standard viewports', async () => {
  for (const width of VIEWPORTS) {
    const page = await newPage(width)
    try {
      for (const route of ROUTES) {
        await gotoReady(page, route)
        const overflow = await page.evaluate(() => {
          const doc = document.scrollingElement || document.documentElement
          const main = document.querySelector('main')
          return {
            docOverflow: doc.scrollWidth - doc.clientWidth,
            mainOverflow: main ? main.scrollWidth - main.clientWidth : 0,
          }
        })
        assert.ok(
          overflow.docOverflow <= 0 && overflow.mainOverflow <= 0,
          `${width}px ${route.path}: horizontal overflow detected (doc=${overflow.docOverflow}, main=${overflow.mainOverflow})`,
        )
      }
    } finally {
      await page.close()
    }
  }
})

test('web-layout-single-vertical-scroller across 5 standard viewports', async () => {
  for (const width of VIEWPORTS) {
    const page = await newPage(width)
    try {
      for (const route of ROUTES) {
        await gotoReady(page, route)
        const scrollers = await page.evaluate(() => {
          const list = []
          for (const el of document.querySelectorAll('*')) {
            if (el === document.documentElement || el === document.body) continue
            const style = getComputedStyle(el)
            if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') continue
            if (el.scrollHeight <= el.clientHeight + 1) continue
            // Whitelisted scrollers: chat log, dialogs/sheets, sidebar scroll area, code blocks.
            if (
              el.closest('[role="log"], [role="dialog"], [data-slot="sheet-content"], .rail-side-scroll, .frame-project, .frame-rail, pre') ||
              el.matches('[role="log"], .group-chat-scroll, .chat-column-scroll, .rail-side-scroll') ||
              el.querySelector('[role="log"]')
            ) {
              continue
            }
            list.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), diff: el.scrollHeight - el.clientHeight })
          }
          const doc = document.scrollingElement || document.documentElement
          if (doc.scrollHeight > doc.clientHeight + 1) {
            list.push({ tag: 'DOCUMENT', cls: '', diff: doc.scrollHeight - doc.clientHeight })
          }
          return list
        })
        assert.ok(
          scrollers.length <= 1,
          `${width}px ${route.path}: expected <= 1 vertical scroller, got ${scrollers.length}: ${JSON.stringify(scrollers)}`,
        )
      }
    } finally {
      await page.close()
    }
  }
})

test('web-layout-mobile-tabbar-no-cover at 375px', async () => {
  const page = await newPage(375, 844)
  try {
    for (const path of PRIMARY_ROUTES) {
      const route = ROUTES.find(r => r.path === path)
      await gotoReady(page, route)
      const tabBar = page.locator('.tab-bar')
      await expect(tabBar, `${path} should render mobile tabbar`).toBeVisible()
      const clearance = await page.evaluate(() => {
        const main = document.querySelector('main')
        const bar = document.querySelector('.tab-bar')
        if (!main || !bar) return null
        main.scrollTop = main.scrollHeight
        const mainRect = main.getBoundingClientRect()
        const barRect = bar.getBoundingClientRect()
        if (mainRect.bottom <= barRect.top + 1) {
          return { maxBottom: mainRect.bottom, barTop: barRect.top }
        }
        const children = [...main.querySelectorAll('section, article, li, [data-pattern-card], footer, button, a')]
          .filter(el => {
            const r = el.getBoundingClientRect()
            // Content of a closed <details> keeps a layout box but is not rendered, so it cannot be covered.
            return r.width > 0 && r.height > 0 && !bar.contains(el) &&
              el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
          })
        const maxBottom = children.reduce((max, el) => Math.max(max, el.getBoundingClientRect().bottom), 0)
        return { maxBottom, barTop: barRect.top }
      })
      assert.ok(
        clearance && clearance.maxBottom <= clearance.barTop + 1,
        `${path}: content bottom (${clearance?.maxBottom}) covered by mobile tabbar top (${clearance?.barTop})`,
      )
    }

    for (const path of SECONDARY_ROUTES) {
      const route = ROUTES.find(r => r.path === path)
      await gotoReady(page, route)
      await expect(page.locator('.tab-bar'), `${path} should not render mobile tabbar`).toHaveCount(0)
    }
  } finally {
    await page.close()
  }
})

test('web-layout-scroll-rows-single-line across 5 standard viewports', async () => {
  for (const width of VIEWPORTS) {
    const page = await newPage(width)
    try {
      for (const route of ROUTES) {
        await gotoReady(page, route)
        const issues = await page.evaluate(() => {
          const errs = []
          for (const el of document.querySelectorAll('[role="tablist"], [data-ui-chips]')) {
            const style = getComputedStyle(el)
            if (style.display === 'none' || style.visibility === 'hidden') continue
            if (el.matches('[data-ui-chips]') && style.flexWrap === 'wrap') continue
            const rect = el.getBoundingClientRect()
            if (rect.width === 0 || rect.height === 0) continue
            const children = [...el.querySelectorAll(':scope > [role="tab"], :scope > [data-ui-chip]')].filter(c => {
              const r = c.getBoundingClientRect()
              return r.width > 0 && r.height > 0
            })
            if (children.length > 1) {
              const tops = children.map(c => c.offsetTop)
              const minTop = Math.min(...tops)
              const maxTop = Math.max(...tops)
              if (maxTop - minTop > 2) {
                errs.push({ type: 'wrapped', cls: String(el.className).slice(0, 60), minTop, maxTop })
              }
            }
            if (el.offsetHeight - el.clientHeight > 0) {
              errs.push({ type: 'scrollbar-visible', cls: String(el.className).slice(0, 60), diff: el.offsetHeight - el.clientHeight })
            }
          }
          return errs
        })
        assert.equal(
          issues.length,
          0,
          `${width}px ${route.path}: scroll row issues: ${JSON.stringify(issues)}`,
        )
      }
    } finally {
      await page.close()
    }
  }
})

test('web-component-one-primary-button across routes', async () => {
  const forbidden = new Set(['确定', '提交', '是', '否'])
  const page = await newPage(1280, 900)
  try {
    for (const route of ROUTES) {
      await gotoReady(page, route)
      const issues = await page.evaluate((badLabels) => {
        const errs = []
        const containers = document.querySelectorAll('[data-pattern-card]:not([data-pattern-card="wide"]), [data-pattern-action-group], [role="toolbar"], [role="dialog"], [data-slot="sheet-content"], .inbox-card')
        for (const box of containers) {
          const primaries = [...box.querySelectorAll('[data-button-variant="primary"], [data-pattern-action="primary"]')]
            .filter(el => {
              const r = el.getBoundingClientRect()
              return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
            })
          if (primaries.length > 1) {
            errs.push({ type: 'multi-primary', count: primaries.length, cls: String(box.className).slice(0, 40) })
          }
        }
        for (const btn of document.querySelectorAll('button, [role="button"]')) {
          const text = (btn.textContent || '').trim()
          if (badLabels.includes(text)) {
            errs.push({ type: 'vague-label', text })
          }
        }
        return errs
      }, Array.from(forbidden))
      assert.equal(issues.length, 0, `${route.path}: primary-button issues: ${JSON.stringify(issues)}`)
    }
  } finally {
    await page.close()
  }
})

test('web-component-one-primary-button keeps investigation proposal actions on one line in priority order', async () => {
  for (const width of VIEWPORTS) {
    const page = await newPage(width)
    try {
      // Measure the resting layout. The list's animated translation can round a 44px rect below 44.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await gotoReady(page, { path: '/?inbox=investigation-proposal#/inbox', ready: '.inbox-card' })
      let card = page.locator('.inbox-card').filter({ hasText: '建议调整展签批量套用流程' })
      // Cadora Iris: select the item; its actions sit in the detail (PC pane, phone 验收详情).
      await card.locator('.inbox-card-select').click()
      card = page.locator('.inbox-detail-actions')
      const actions = card.getByRole('button')
      await expect(actions).toHaveCount(3)
      await expect(card.locator('[data-button-variant="primary"]')).toHaveText('先不做')

      const { groupWidth, buttons } = await actions.evaluateAll(elements => ({
        groupWidth: elements[0].closest('.inbox-card-actions, .inbox-detail-actions').getBoundingClientRect().width,
        buttons: elements.map(element => {
          const { left, right, top, width, height } = element.getBoundingClientRect()
          const label = document.createRange()
          label.selectNodeContents(element)
          return { left, right, top, width, height, label: element.textContent.trim(), lines: label.getClientRects().length }
        }).sort((a, b) => a.left - b.left),
      }))
      assert.ok(groupWidth > 0, `${width}px: action group collapsed`)
      assert.ok(buttons.every(button => button.top === buttons[0].top && button.lines === 1),
        `${width}px: actions wrapped: ${JSON.stringify(buttons)}`)
      const minTarget = width <= 768 ? 44 : 32
      for (const [index, button] of buttons.entries()) {
        assert.ok(button.width >= minTarget && button.height >= minTarget,
          `${width}px: undersized action ${button.label} (${button.width}×${button.height}, minimum ${minTarget}×${minTarget})`)
        assert.ok(button.left >= (buttons[index - 1]?.right ?? 0) && button.right <= width,
          `${width}px: ${button.label} overlaps another action or the viewport edge`)
      }
      assert.deepEqual(buttons.map(button => button.label),
        ['查看详情', '建任务', '先不做'],
        `${width}px: action priority order`)
    } finally {
      await page.close()
    }
  }
})

test('web-component-state-not-color-only across routes', async () => {
  const page = await newPage(1280, 900)
  try {
    for (const route of ROUTES) {
      await gotoReady(page, route)
      const issues = await page.evaluate(() => {
        const errs = []
        for (const el of document.querySelectorAll('[data-board-status], [data-pattern-label="pill"], .inbox-status')) {
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.height === 0) continue
          const label = (el.getAttribute('aria-label') || el.textContent || '').trim()
          if (!label) {
            errs.push({ cls: String(el.className).slice(0, 40), tag: el.tagName })
          }
        }
        return errs
      })
      assert.equal(issues.length, 0, `${route.path}: color-only state elements: ${JSON.stringify(issues)}`)
    }
  } finally {
    await page.close()
  }
})

test('web-token-contrast in light and dark themes', async () => {
  const page = await newPage(1280, 900)
  try {
    await gotoReady(page, ROUTES[0])
    for (const dark of [false, true]) {
      await page.evaluate((isDark) => {
        document.documentElement.classList.toggle('dark', isDark)
      }, dark)
      const failures = await page.evaluate(() => {
        const pairs = [
          ['--ui-ink-1', '--ui-surface-1'],
          ['--ui-ink-2', '--ui-surface-1'],
          ['--ui-ink-1', '--ui-surface-2'],
          ['--ui-ink-2', '--ui-surface-2'],
          ['--ui-on-primary', '--ui-primary'],
          ['--ui-success-ink', '--ui-pill-success-bg'],
          ['--ui-warning-ink', '--ui-pill-warning-bg'],
          ['--ui-danger-ink', '--ui-danger-soft'],
        ]
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        const toRgb = (cssColor) => {
          ctx.clearRect(0, 0, 1, 1)
          ctx.fillStyle = cssColor
          ctx.fillRect(0, 0, 1, 1)
          const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
          return [r, g, b]
        }
        const luminance = ([r, g, b]) => {
          const [lr, lg, lb] = [r, g, b].map(v => {
            const s = v / 255
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
        }
        const contrast = (fg, bg) => {
          const l1 = luminance(fg)
          const l2 = luminance(bg)
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
        }
        const cs = getComputedStyle(document.documentElement)
        const errs = []
        for (const [fgVar, bgVar] of pairs) {
          const fgVal = cs.getPropertyValue(fgVar).trim()
          const bgVal = cs.getPropertyValue(bgVar).trim()
          const ratio = contrast(toRgb(fgVal), toRgb(bgVal))
          if (ratio < 4.5) {
            errs.push({ fgVar, bgVar, ratio: Math.round(ratio * 100) / 100 })
          }
        }
        return errs
      })
      assert.equal(failures.length, 0, `${dark ? 'dark' : 'light'} theme contrast < 4.5: ${JSON.stringify(failures)}`)
    }
  } finally {
    await page.close()
  }
})
