// cadora: T-634 C1 C2 C4
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const taskPath = '/#/p/mist-tide/task/T-91021'

const browser = await chromium.launch()
try {
  async function openTask(width, { collapseSidebar = false } = {}) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width <= 768,
      serviceWorkers: 'block',
    })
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

  for (const width of [390, 500]) {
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
      assert.equal(geo.headerHeight, 48, `${width}px: mobile header height remains 48px`)
      assert.ok(geo.h1Width > 0, `${width}px: mobile title visible`)
      assert.equal(geo.h1Font, '16px', `${width}px: mobile title font size remains 16px`)
      assert.equal(geo.actionGroupBottom, 900, `${width}px: mobile action bar stays docked at bottom`)
    } finally {
      await page.close()
    }
  }

  for (const width of [1024, 1280]) {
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
      assert.equal(geo.headerHeight, 56, `${width}px: desktop header height remains 56px`)
      assert.equal(geo.paddingLeft, '24px', `${width}px: desktop header left padding remains 24px`)
      assert.equal(geo.paddingRight, '24px', `${width}px: desktop header right padding remains 24px`)
      assert.ok(geo.h1Width > 0, `${width}px: desktop title visible`)
      assert.equal(geo.h1Font, '14px', `${width}px: desktop title font size remains 14px`)
      assert.ok(geo.maxButtonRight <= geo.headerRight - 24 + 1, `${width}px: desktop actions stay within right padding`)
    } finally {
      await page.close()
    }
  }

  console.log('ok t634-task-detail-narrow-header')
} finally {
  await browser.close()
}
