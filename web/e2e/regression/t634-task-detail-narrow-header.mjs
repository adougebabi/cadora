// cadora: T-634 C1
// cadora: T-634 C2
// cadora: T-634 C4
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.env.BASE_URL_PREVIEW || process.env.BASE_URL || process.argv[2]
const base = (preview || 'http://cadora.test').replace(/\/$/, '')
const visualBase = process.env.VISUAL_BASE ? process.env.VISUAL_BASE.replace(/\/$/, '') : null
const taskPath = '/#/p/mist-tide/task/T-91021'

const browser = await chromium.launch()
try {
  async function openTask(targetBase, width, { collapseSidebar = false, useDistRoute = false } = {}) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width <= 768,
      serviceWorkers: 'block',
    })
    if (useDistRoute) {
      await page.route(`${targetBase}/**`, route => {
        const { pathname } = new URL(route.request().url())
        const file = pathname === '/' ? 'index.html' : pathname.slice(1)
        return route.fulfill({ path: fileURLToPath(new URL(`../../dist/${file}`, import.meta.url)) })
      })
    }
    await page.addInitScript(collapsed => {
      if (collapsed) localStorage.setItem('cadora.sidebar.collapsed', 'true')
      else localStorage.removeItem('cadora.sidebar.collapsed')
    }, collapseSidebar)
    await page.goto(`${targetBase}${taskPath}`)
    const header = page.locator('main header:has(h1)')
    await expect(header).toBeVisible()
    await expect(header.getByRole('heading', { level: 1 })).toContainText('任务详情')
    await expect(page.locator('[role="group"][aria-label="任务操作"]')).toBeVisible()
    return { page, header }
  }

  async function measureHeaderAndActions(header, isMobile) {
    return header.evaluate((el, mobile) => {
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const h1 = el.querySelector('h1')
      const h1Rect = h1.getBoundingClientRect()
      const h1Style = getComputedStyle(h1)
      const actionScope = mobile
        ? document.querySelector('[role="group"][aria-label="任务操作"]')
        : el.querySelector('[data-page-top-bar-action]')
      const actionRect = actionScope?.getBoundingClientRect()
      const buttons = actionScope
        ? [...actionScope.querySelectorAll('button, [role=button], a')].map(b => {
            const br = b.getBoundingClientRect()
            return {
              text: b.textContent?.trim() ?? '',
              top: Math.round(br.top),
              bottom: Math.round(br.bottom),
              width: Math.round(br.width),
              height: Math.round(br.height),
            }
          })
        : []
      return {
        headerHeight: Math.round(r.height),
        headerTop: Math.round(r.top),
        paddingLeft: style.paddingLeft,
        paddingRight: style.paddingRight,
        borderBottomWidth: style.borderBottomWidth,
        backgroundColor: style.backgroundColor,
        h1HasPositiveWidth: h1Rect.width > 0,
        h1FontSize: h1Style.fontSize,
        h1LineHeight: h1Style.lineHeight,
        actionTop: actionRect ? Math.round(actionRect.top) : null,
        actionBottom: actionRect ? Math.round(actionRect.bottom) : null,
        actionHeight: actionRect ? Math.round(actionRect.height) : null,
        buttons,
      }
    }, isMobile)
  }

  // C1 & C2: 769-1023px (sidebar expanded & collapsed)
  for (const width of [769, 800, 900, 1023]) {
    for (const collapseSidebar of [false, true]) {
      const { page, header } = await openTask(base, width, { collapseSidebar, useDistRoute: !preview })
      const label = `${width}px (${collapseSidebar ? 'sidebar collapsed' : 'sidebar expanded'})`
      try {
        const metrics = await header.evaluate(el => {
          const headerRect = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          const padRight = parseFloat(style.paddingRight) || 0
          const padLeft = parseFloat(style.paddingLeft) || 0
          const h1 = el.querySelector('h1')
          const h1Rect = h1.getBoundingClientRect()
          const actionWrap = el.querySelector('[data-page-top-bar-action]')
          const buttons = actionWrap
            ? [...actionWrap.querySelectorAll('button, [role=button], a')].map(btn => {
                const r = btn.getBoundingClientRect()
                const cx = r.left + r.width / 2
                const cy = r.top + r.height / 2
                const hit = document.elementFromPoint(cx, cy)
                return {
                  text: btn.textContent?.trim() ?? '',
                  left: r.left,
                  right: r.right,
                  width: r.width,
                  height: r.height,
                  clickable: Boolean(hit && (hit === btn || btn.contains(hit))),
                }
              })
            : []
          return {
            viewportWidth: window.innerWidth,
            scrollWidth: document.scrollingElement.scrollWidth,
            clientWidth: document.scrollingElement.clientWidth,
            headerLeft: headerRect.left,
            headerRight: headerRect.right,
            padLeft,
            padRight,
            h1Width: h1Rect.width,
            h1Height: h1Rect.height,
            buttons,
          }
        })

        assert.ok(metrics.scrollWidth <= metrics.clientWidth, `${label}: no horizontal overflow`)
        assert.ok(metrics.h1Width > 0 && metrics.h1Height > 0, `${label}: header title has positive size`)
        assert.ok(metrics.buttons.length >= 4, `${label}: all task actions are rendered`)
        for (const btn of metrics.buttons) {
          assert.ok(btn.width > 0 && btn.height > 0, `${label}: button "${btn.text}" is visible`)
          assert.ok(btn.left >= metrics.headerLeft + metrics.padLeft - 1, `${label}: button "${btn.text}" within left padding`)
          assert.ok(btn.right <= metrics.headerRight - metrics.padRight + 1, `${label}: button "${btn.text}" not clipped on right`)
          assert.ok(btn.right <= metrics.viewportWidth, `${label}: button "${btn.text}" within viewport`)
          assert.ok(btn.clickable, `${label}: button "${btn.text}" is reachable/clickable`)
        }
      } finally {
        await page.close()
      }
    }
  }

  // C4: 390, 500, 768 (mobile) and 1280, 1440 (desktop) unchanged vs baseline
  for (const width of [390, 500, 768, 1280, 1440]) {
    const isMobile = width <= 768
    const { page, header } = await openTask(base, width, { useDistRoute: !preview })
    let current
    try {
      await expect(header).toHaveAttribute('data-page-top-bar', isMobile ? 'mobile' : 'desktop')
      if (!isMobile) await expect(header).toHaveAttribute('data-page-header', 'desktop')
      current = await measureHeaderAndActions(header, isMobile)
      if (isMobile) {
        assert.equal(current.headerHeight, 48, `${width}px: mobile header height remains 48px`)
        assert.equal(current.h1FontSize, '16px', `${width}px: mobile title font size remains 16px`)
        assert.equal(current.actionBottom, 900, `${width}px: mobile action bar stays docked at bottom`)
      } else {
        assert.equal(current.headerHeight, 56, `${width}px: desktop header height remains 56px`)
        assert.equal(current.paddingLeft, '24px', `${width}px: desktop header left padding remains 24px`)
        assert.equal(current.paddingRight, '24px', `${width}px: desktop header right padding remains 24px`)
        assert.equal(current.h1FontSize, '14px', `${width}px: desktop title font size remains 14px`)
      }
      assert.ok(current.h1HasPositiveWidth, `${width}px: header title visible`)
    } finally {
      await page.close()
    }

    if (visualBase) {
      const { page: basePage, header: baseHeader } = await openTask(visualBase, width)
      try {
        const baseline = await measureHeaderAndActions(baseHeader, isMobile)
        assert.deepEqual(current, baseline, `${width}px: header and action geometry/styles match VISUAL_BASE`)
      } finally {
        await basePage.close()
      }
    }
  }

  console.log('ok t634-task-detail-narrow-header')
} finally {
  await browser.close()
}
