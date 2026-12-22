// cadora: T-713 C2 C4 C5 C6 C7 C8
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { motionServer } from './motion-server.mjs'

const server = await motionServer()
const { base } = server
const browser = await chromium.launch()

async function recordTransitions(page) {
  await page.addInitScript(() => {
    globalThis.motionFrames = []
    document.addEventListener('transitionrun', event => {
      const el = event.target
      if (!(el instanceof HTMLElement)) return
      const kind = el.getAttribute('data-motion-presence')
        ?? (el.hasAttribute('data-ui-tab-indicator') ? 'tab' : el.hasAttribute('data-motion-fold') ? 'fold' : undefined)
      if (!kind) return
      const animation = el.getAnimations().find(entry => entry.transitionProperty === event.propertyName)
      const matrix = new DOMMatrix(getComputedStyle(el).transform)
      globalThis.motionFrames.push({
        kind,
        property: event.propertyName,
        duration: animation?.effect.getTiming().duration,
        closing: el.hasAttribute('data-ending-style'),
        scaleX: matrix.a,
        scaleY: matrix.d,
        x: matrix.e,
        y: matrix.f,
      })
    })
  })
}

const scale = locator => locator.evaluate(el => Number.parseFloat(getComputedStyle(el).scale) || 1)

try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 768, serviceWorkers: 'block' })
    await recordTransitions(page)
    await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
    const more = page.locator('main header').getByRole('button', { name: '更多', exact: true })
    await more.click()
    const popup = page.locator('[data-slot="dropdown-menu-content"][data-open]')
    await expect(popup).toBeVisible()
    const direction = await popup.getAttribute('data-side')
    const enter = () => page.evaluate(() => globalThis.motionFrames.find(frame => frame.kind === 'anchor' && frame.property === 'transform' && !frame.closing))
    await expect.poll(enter).toBeTruthy()
    const opening = await enter()
    assert.ok(opening.duration >= 200 && opening.duration <= 240)
    assert.equal(opening.scaleX, 1)
    assert.equal(opening.scaleY, 1)
    if (direction === 'bottom') assert.ok(opening.y < 0, 'popup enters from its trigger above')
    else if (direction === 'top') assert.ok(opening.y > 0, 'popup enters from its trigger below')
    else assert.ok(opening.x || opening.y, 'popup has a directional offset')
    await expect(popup).toHaveCSS('opacity', '1')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => globalThis.motionFrames.find(frame =>
      frame.kind === 'anchor' && frame.property === 'opacity' && frame.closing)?.duration)).toBe(150)
    await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0)

    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    const form = page.locator('[data-slot="dialog-content"][data-open], [data-slot="sheet-content"][data-open]')
    await expect(form).toBeVisible()
    await expect(form).toHaveCSS('opacity', '1')
    const disabled = form.locator('button[type=submit]')
    await expect(disabled).toBeDisabled()
    await disabled.dispatchEvent('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
    assert.equal(await scale(disabled), 1)
    await expect(disabled).not.toHaveAttribute('data-motion-pressed', '')
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)

    await page.goto(`${base}/#/inbox`)
    const chip = page.getByRole('button', { name: /^全部 \(/ })
    await chip.hover()
    await page.mouse.down()
    await expect.poll(() => scale(chip)).toBe(0.97)
    await page.mouse.up()
    await expect.poll(() => scale(chip)).toBe(1)
    await chip.press('Space')
    assert.equal(await scale(chip), 1)
    await expect(chip).not.toHaveAttribute('data-motion-pressed', '')

    await page.goto(`${base}/#/settings`)
    const indicator = page.locator('[data-ui-tab-indicator]')
    const initialX = await indicator.evaluate(el => el.getBoundingClientRect().x)
    await page.getByRole('tab', { name: '引擎', exact: true }).click()
    await expect.poll(() => page.evaluate(() => globalThis.motionFrames.find(frame =>
      frame.kind === 'tab' && frame.property === 'translate')?.duration)).toBeGreaterThanOrEqual(200)
    await expect.poll(() => indicator.evaluate(el => el.getBoundingClientRect().x)).toBeGreaterThan(initialX)

    await page.goto(base)
    const toggle = page.locator('main button[aria-controls^="workbench-project-"]').first()
    const id = await toggle.getAttribute('aria-controls')
    const fold = page.locator(`[id="${id}"]`)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await toggle.click()
    await expect.poll(() => fold.evaluate(el => el.getBoundingClientRect().height)).toBe(0)
    await expect(fold.locator('a').first()).toBeHidden()
    await toggle.click()
    await expect.poll(() => page.evaluate(() => globalThis.motionFrames.filter(frame =>
      frame.kind === 'fold' && frame.property === 'grid-template-rows').map(frame => frame.duration))).toEqual([150, 220])
    await expect.poll(() => fold.evaluate(el => el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0)).toBe(true)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await toggle.click()
    assert.equal(await fold.evaluate(el => el.getBoundingClientRect().height), 0)
    await toggle.click()
    assert.ok(await fold.evaluate(el => el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0))
    assert.equal(await fold.evaluate(el => el.getAnimations().length), 0)
    await page.goto(`${base}/#/p/mist-tide/group?tab=board`)
    await more.click()
    await expect(popup).toBeVisible()
    await expect(popup).toHaveCSS('transform', 'none')
    await expect(popup).toHaveCSS('opacity', '1')
    assert.equal(await popup.evaluate(el => el.getAnimations().length), 0)
    await page.goto(`${base}/#/inbox`)
    await chip.hover()
    await page.mouse.down()
    assert.equal(await scale(chip), 1)
    await page.mouse.up()
    await page.goto(`${base}/#/settings`)
    await page.getByRole('tab', { name: '引擎', exact: true }).click()
    assert.equal(await indicator.evaluate(el => el.getAnimations().length), 0)
    await page.close()
  }
  console.log('ok motion-overlay')
} finally {
  await browser.close()
  await server.close()
}
