// cadora: T-634 C1
// cadora: T-634 C2
// cadora: T-634 C4
// Task detail at every width: the header names the task without overflowing, and every action (header buttons and the
// 任务操作 bar) is fully on screen and reachable, with the sidebar expanded or collapsed.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch()

async function check(width, collapseSidebar) {
  const label = `${width}px (${collapseSidebar ? 'sidebar collapsed' : 'default sidebar'})`
  const mobile = width <= 768
  const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: mobile, serviceWorkers: 'block' })
  try {
    await page.addInitScript(collapsed => {
      if (collapsed) localStorage.setItem('cadora.sidebar.collapsed', 'true')
      else localStorage.removeItem('cadora.sidebar.collapsed')
    }, collapseSidebar)
    await page.goto(`${base}/#/p/mist-tide/task/T-91021`)
    const header = page.locator('main header:has(h1)')
    const actions = page.getByRole('group', { name: '任务操作' })
    await expect(header.getByRole('heading', { level: 1 })).toContainText('T-91021')
    await expect(header).toHaveAttribute('data-page-top-bar', mobile ? 'mobile' : 'desktop')
    await expect(header.getByRole('button', { name: '更多操作' })).toBeVisible()
    for (const name of ['打回修改', '确认并合并']) await expect(actions.getByRole('button', { name })).toBeVisible()

    const m = await header.evaluate(el => {
      const bar = document.querySelector('[role="group"][aria-label="任务操作"]')
      const controls = root => [...root.querySelectorAll('button, [role=button], a')].map(control => {
        const r = control.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return { name: control.getAttribute('aria-label') || control.textContent.trim(), left: r.left, right: r.right,
          top: r.top, bottom: r.bottom, reachable: Boolean(hit && control.contains(hit)) }
      })
      const box = el.getBoundingClientRect()
      const title = el.querySelector('h1').getBoundingClientRect()
      const doc = document.scrollingElement
      return {
        frameTop: el.closest('main').getBoundingClientRect().top,
        overflow: doc.scrollWidth - doc.clientWidth, box: box.toJSON(), title: title.toJSON(),
        barBottom: bar.getBoundingClientRect().bottom,
        controls: [...controls(el), ...controls(bar)],
      }
    })
    assert.ok(m.overflow <= 0, `${label}: no horizontal overflow`)
    assert.ok(Math.abs(m.box.top - m.frameTop) < 1 && m.box.height <= 56, `${label}: one header row at the top of the page, got ${m.box.height}px at ${m.box.top}`)
    assert.ok(m.title.width > 0 && m.title.height > 0, `${label}: header title is visible`)
    for (const control of m.controls) {
      assert.ok(control.left >= 0 && control.right <= width && control.top >= 0 && control.bottom <= 900,
        `${label}: "${control.name}" is fully on screen`)
      assert.ok(control.reachable, `${label}: "${control.name}" is not covered`)
    }
    if (mobile) assert.equal(Math.round(m.barBottom), 900, `${label}: the action bar stays docked at the bottom`)
  } finally {
    await page.close()
  }
}

try {
  for (const width of [390, 500, 768, 1280, 1440]) await check(width, false)
  for (const width of [769, 800, 900, 1023]) for (const collapsed of [false, true]) await check(width, collapsed)
  console.log('ok t634-task-detail-narrow-header')
} finally {
  await browser.close()
}
