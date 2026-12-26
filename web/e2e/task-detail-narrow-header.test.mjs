// cadora: T-634 C1
// cadora: T-634 C2
// cadora: T-634 C4
// Build with VITE_DATA=mock in web, then run: node --test web/e2e/task-detail-narrow-header.test.mjs
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const preview = process.env.BASE_URL_PREVIEW
const base = (preview ?? 'http://cadora.test').replace(/\/$/, '')
const taskPath = '/#/p/mist-tide/task/T-91021'

let browser
before(async () => { browser = await chromium.launch() })
after(async () => { await browser?.close() })

async function openTask(width, { collapseSidebar = false } = {}) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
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
  await page.addInitScript(collapsed => {
    if (collapsed) localStorage.setItem('cadora.sidebar.collapsed', 'true')
    else localStorage.removeItem('cadora.sidebar.collapsed')
  }, collapseSidebar)
  await page.goto(`${base}${taskPath}`)
  const header = page.locator('main header:has(h1)')
  await expect(header).toBeVisible()
  await expect(header.getByRole('heading', { level: 1 })).toContainText('任务详情')
  await expect(page.locator('[role="group"][aria-label="任务操作"]')).toBeVisible()
  return { page, header }
}

test('T-634 C1/C2: 769-1023px 窄 PC/平板任务详情页头标题可见且操作区不裁切', async () => {
  for (const width of [769, 800, 900, 1023]) {
    for (const collapseSidebar of [false, true]) {
      const { page, header } = await openTask(width, { collapseSidebar })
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
                  top: r.top,
                  bottom: r.bottom,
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
        // Cadora Iris: the header keeps only the "更多操作" menu; the decision lives in the 任务操作 group.
        assert.ok(metrics.buttons.length >= 1, `${label}: the task menu is rendered`)
        const decision = await page.locator('[role="group"][aria-label="任务操作"] button').evaluateAll(list => list.map(btn => {
          const r = btn.getBoundingClientRect()
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          return { text: btn.textContent?.trim() ?? '', right: r.right, bottom: r.bottom, clickable: Boolean(hit && (hit === btn || btn.contains(hit))) }
        }))
        assert.equal(decision.length, 2, `${label}: both decision actions are rendered`)
        for (const btn of decision) {
          assert.ok(btn.right <= metrics.viewportWidth && btn.bottom <= 900, `${label}: decision "${btn.text}" is on screen`)
          assert.ok(btn.clickable, `${label}: decision "${btn.text}" is reachable/clickable`)
        }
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
})

test('T-634 C4: 手机宽度与常规 PC 宽度页头与操作区关键几何不变', async () => {
  for (const width of [390, 500, 768]) {
    const { page, header } = await openTask(width)
    try {
      await expect(header).toHaveAttribute('data-page-top-bar', 'mobile')
      const geo = await header.evaluate(el => {
        const h1 = el.querySelector('h1')
        const group = document.querySelector('[role="group"][aria-label="任务操作"]')
        return {
          headerHeight: el.getBoundingClientRect().height,
          h1Width: h1.getBoundingClientRect().width,
          h1Font: getComputedStyle(h1).fontSize,
          actionGroupBottom: group?.getBoundingClientRect().bottom ?? null,
        }
      })
      assert.equal(geo.headerHeight, 72, `${width}px: mobile header height is --ui-page-header-mobile-h (Cadora Iris 72px)`)
      assert.ok(geo.h1Width > 0, `${width}px: mobile title visible`)
      assert.equal(geo.h1Font, '17px', `${width}px: mobile title font size is --ui-text-page-header-mobile`)
      assert.equal(geo.actionGroupBottom, 900, `${width}px: mobile action bar stays docked at bottom`)
    } finally {
      await page.close()
    }
  }

  for (const width of [1024, 1280, 1440]) {
    const { page, header } = await openTask(width)
    try {
      await expect(header).toHaveAttribute('data-page-header', 'desktop')
      const geo = await header.evaluate(el => {
        const r = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const h1 = el.querySelector('h1')
        const buttons = [...el.querySelectorAll('button, [role=button]')].map(b => b.getBoundingClientRect())
        return {
          headerHeight: r.height,
          headerRight: r.right,
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          h1Width: h1.getBoundingClientRect().width,
          h1Font: getComputedStyle(h1).fontSize,
          maxButtonRight: Math.max(...buttons.map(b => b.right)),
        }
      })
      assert.equal(geo.headerHeight, 88, `${width}px: desktop header height is --ui-page-header-h`)
      assert.equal(geo.paddingLeft, '32px', `${width}px: desktop header left padding is the Cadora Iris 32px`)
      assert.equal(geo.paddingRight, '32px', `${width}px: desktop header right padding is the Cadora Iris 32px`)
      assert.ok(geo.h1Width > 0, `${width}px: desktop title visible`)
      assert.equal(geo.h1Font, '20px', `${width}px: desktop title font size is --ui-text-1`)
      assert.ok(geo.maxButtonRight <= geo.headerRight - 32 + 1, `${width}px: desktop actions stay within right padding`)
    } finally {
      await page.close()
    }
  }
})
