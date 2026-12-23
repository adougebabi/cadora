// cadora: T-713 C2 C4 C5 C6 C7 C8
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const preview = await previewBase()
const { base } = preview
const timeout = 10_000
const browser = await chromium.launch({ timeout }).catch(error => {
  preview.close()
  throw error
})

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

async function readOpeningTransition(page, step, trigger, popup) {
  await step(trigger, target => target.waitFor({ state: 'visible', timeout }))
  const session = await page.context().newCDPSession(page)
  try {
    // Keep the real CSS transition alive until its timing and starting transform are sampled.
    await session.send('Animation.enable')
    await session.send('Animation.setPlaybackRate', { playbackRate: 0 })
    await step(trigger, target => target.click({ timeout }))
    await step(popup, target => expect(target).toBeVisible({ timeout }))
    let opening
    await step(popup, target => expect.poll(async () => {
      opening = await target.evaluate(el => {
        const transition = el.getAnimations().find(animation => animation.transitionProperty === 'transform')
        const effect = transition?.effect
        if (!effect) return null
        const duration = effect.getTiming().duration
        if (!Number.isFinite(duration)) return null
        const matrix = new DOMMatrix(effect.getKeyframes()[0].transform)
        return { duration, scaleX: matrix.a, scaleY: matrix.d, x: matrix.e, y: matrix.f }
      }, undefined, { timeout: 1_000 })
      return opening
    }, { timeout, message: '等待注册展开 transform 过渡' }).toBeTruthy())
    return opening
  } finally {
    await session.send('Animation.setPlaybackRate', { playbackRate: 1 })
    await session.detach()
  }
}

try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 768, serviceWorkers: 'block' })
    const step = waitDiagnostics(page, timeout)
    await recordTransitions(page)
    await step(`${base}/#/p/mist-tide/group?tab=board`, target => page.goto(target))
    const more = page.locator('main header').getByRole('button', { name: '更多', exact: true })
    const popup = page.locator('[data-slot="dropdown-menu-content"][data-open]')
    const opening = await readOpeningTransition(page, step, more, popup)
    const direction = await step(popup, target => target.getAttribute('data-side'))
    assert.ok(opening.duration >= 200 && opening.duration <= 240,
      `${width}px: 下拉浮层展开 transform 期望 200–240ms，实测 ${opening.duration}ms`)
    assert.equal(opening.scaleX, 1)
    assert.equal(opening.scaleY, 1)
    if (direction === 'bottom') assert.ok(opening.y < 0, 'popup enters from its trigger above')
    else if (direction === 'top') assert.ok(opening.y > 0, 'popup enters from its trigger below')
    else assert.ok(opening.x || opening.y, 'popup has a directional offset')
    await step(popup, target => expect(target).toHaveCSS('opacity', '1'))
    await page.keyboard.press('Escape')
    await step(popup, () => expect.poll(() => page.evaluate(() => globalThis.motionFrames.find(frame =>
      frame.kind === 'anchor' && frame.property === 'opacity' && frame.closing)?.duration)).toBe(150))
    await step(page.locator('[data-slot="dropdown-menu-content"]'), target => expect(target).toHaveCount(0))

    await step(page.getByRole('button', { name: '新建任务', exact: true }), target => target.click())
    const form = page.locator('[data-slot="dialog-content"][data-open], [data-slot="sheet-content"][data-open]')
    await step(form, target => expect(target).toBeVisible())
    await step(form, target => expect(target).toHaveCSS('opacity', '1'))
    const disabled = form.locator('button[type=submit]')
    await step(disabled, target => expect(target).toBeDisabled())
    await step(disabled, target => target.dispatchEvent('pointerdown', { button: 0, pointerId: 1, isPrimary: true }))
    assert.equal(await step(disabled, target => scale(target)), 1)
    await step(disabled, target => expect(target).not.toHaveAttribute('data-motion-pressed', ''))
    await page.keyboard.press('Escape')
    await step(form, target => expect(target).toHaveCount(0))

    await step(`${base}/#/inbox`, target => page.goto(target))
    const chip = page.getByRole('button', { name: /^全部 \(/ })
    await step(chip, target => target.hover())
    await page.mouse.down()
    await step(chip, target => expect.poll(() => scale(target)).toBe(0.97))
    await page.mouse.up()
    await step(chip, target => expect.poll(() => scale(target)).toBe(1))
    await step(chip, target => target.press('Space'))
    assert.equal(await step(chip, target => scale(target)), 1)
    await step(chip, target => expect(target).not.toHaveAttribute('data-motion-pressed', ''))

    await step(`${base}/#/settings`, target => page.goto(target))
    const indicator = page.locator('[data-ui-tab-indicator]')
    const initialX = await step(indicator, target => target.evaluate(el => el.getBoundingClientRect().x))
    await step(page.getByRole('tab', { name: '引擎', exact: true }), target => target.click())
    await step(indicator, () => expect.poll(() => page.evaluate(() => globalThis.motionFrames.find(frame =>
      frame.kind === 'tab' && frame.property === 'translate')?.duration)).toBeGreaterThanOrEqual(200))
    await step(indicator, target => expect.poll(() => target.evaluate(el => el.getBoundingClientRect().x)).toBeGreaterThan(initialX))

    await step(base, target => page.goto(target))
    const toggle = page.locator('main button[aria-controls^="workbench-project-"]').first()
    const id = await step(toggle, target => target.getAttribute('aria-controls'))
    const fold = page.locator(`[id="${id}"]`)
    await step(toggle, target => expect(target).toHaveAttribute('aria-expanded', 'true'))
    await step(toggle, target => target.click())
    await step(fold, target => expect.poll(() => target.evaluate(el => el.getBoundingClientRect().height)).toBe(0))
    await step(fold.locator('a').first(), target => expect(target).toBeHidden())
    await step(toggle, target => target.click())
    await step(fold, () => expect.poll(() => page.evaluate(() => globalThis.motionFrames.filter(frame =>
      frame.kind === 'fold' && frame.property === 'grid-template-rows').map(frame => frame.duration))).toEqual([150, 220]))
    await step(fold, target => expect.poll(() => target.evaluate(el =>
      el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0)).toBe(true))

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await step(toggle, target => target.click())
    assert.equal(await step(fold, target => target.evaluate(el => el.getBoundingClientRect().height)), 0)
    await step(toggle, target => target.click())
    assert.ok(await step(fold, target => target.evaluate(el => el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0)))
    assert.equal(await step(fold, target => target.evaluate(el => el.getAnimations().length)), 0)
    await step(`${base}/#/p/mist-tide/group?tab=board`, target => page.goto(target))
    await step(more, target => target.click())
    await step(popup, target => expect(target).toBeVisible())
    await step(popup, target => expect(target).toHaveCSS('transform', 'none'))
    await step(popup, target => expect(target).toHaveCSS('opacity', '1'))
    assert.equal(await step(popup, target => target.evaluate(el => el.getAnimations().length)), 0)
    await step(`${base}/#/inbox`, target => page.goto(target))
    await step(chip, target => target.hover())
    await page.mouse.down()
    assert.equal(await step(chip, target => scale(target)), 1)
    await page.mouse.up()
    await step(`${base}/#/settings`, target => page.goto(target))
    await step(page.getByRole('tab', { name: '引擎', exact: true }), target => target.click())
    assert.equal(await step(indicator, target => target.evaluate(el => el.getAnimations().length)), 0)
    await page.close()
  }
  console.log('ok motion-overlay')
} finally {
  await browser.close()
  preview.close()
}
