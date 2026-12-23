// cadora: T-715 C1 C2 C3 C4 C5 C6
// Overlay enter/exit, press feedback, tab indicator slide and fold height motion on PC (1280) and phone (375).
// Runs on its own: without a base URL it builds web with VITE_DATA=mock and serves it (see ../preview-base.mjs).
//   node web/e2e/regression/t715-motion-overlay.mjs [base-url]
// Screenshots of two moments per motion go to $CADORA_EVIDENCE_DIR (or the system temp dir), never into the repo.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect as baseExpect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'

// Busy CI machines get more time for each wait; the motion timings themselves are asserted exactly.
const expect = baseExpect.configure({ timeout: 15_000 })
const preview = await previewBase()
const { base } = preview
// Evidence lands at the top of $CADORA_EVIDENCE_DIR so it ships with the task; names say device and moment.
const evidence = process.env.CADORA_EVIDENCE_DIR || join(tmpdir(), 't715-motion')
mkdirSync(evidence, { recursive: true })
const videoTmp = mkdtempSync(join(tmpdir(), 't715-video-'))
const device = width => (width >= 1024 ? 'pc' : 'mobile')
const shotPath = (width, name) => join(evidence, `t715-${device(width)}-${name}.png`)
const browser = await chromium.launch()

// Every transition that starts on a motion element is logged with its token duration and the
// transform it starts from, so the assertions read what the browser actually ran.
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
      const style = getComputedStyle(el)
      const matrix = new DOMMatrix(style.transform)
      // When the event is handled after a short transition already ended, read the declared duration.
      const declared = () => {
        const names = style.transitionProperty.split(',').map(v => v.trim())
        const times = style.transitionDuration.split(',').map(v => v.trim())
        const index = names.indexOf(event.propertyName) >= 0 ? names.indexOf(event.propertyName) : names.indexOf('all')
        const value = index >= 0 ? times[index % times.length] : undefined
        return value === undefined ? undefined : parseFloat(value) * (value.endsWith('ms') ? 1 : 1000)
      }
      globalThis.motionFrames.push({
        kind,
        slot: el.getAttribute('data-slot'),
        property: event.propertyName,
        duration: animation?.effect.getTiming().duration ?? declared(),
        closing: el.hasAttribute('data-ending-style'),
        scaleX: matrix.a,
        scaleY: matrix.d,
        x: matrix.e,
        y: matrix.f,
      })
    })
    // Exit timing is also read straight from the element once Base UI marks it as ending, so a
    // missed transitionrun on a busy machine does not hide the exit duration.
    new MutationObserver(records => {
      for (const { target: el } of records) {
        if (!(el instanceof HTMLElement) || !el.hasAttribute('data-ending-style')) continue
        const kind = el.getAttribute('data-motion-presence')
        if (!kind) continue
        getComputedStyle(el).opacity
        for (const animation of el.getAnimations()) {
          globalThis.motionFrames.push({
            kind, slot: el.getAttribute('data-slot'), property: animation.transitionProperty,
            duration: animation.effect.getTiming().duration, closing: true,
          })
        }
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-ending-style'] })
  })
}

const frames = page => page.evaluate(() => globalThis.motionFrames)
const clearFrames = page => page.evaluate(() => { globalThis.motionFrames = [] })
const frame = (page, match) => expect.poll(async () => (await frames(page)).find(f =>
  Object.entries(match).every(([key, value]) => f[key] === value))).toBeTruthy()
const findFrame = async (page, match) => (await frames(page)).find(f =>
  Object.entries(match).every(([key, value]) => f[key] === value))
const scale = locator => locator.evaluate(el => Number.parseFloat(getComputedStyle(el).scale) || 1)
const center = locator => locator.evaluate(el => {
  const r = el.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})

// True when a value strictly between the start and end shows up, i.e. the move is not a jump.
const between = (value, from, to) => value > Math.min(from, to) + 1 && value < Math.max(from, to) - 1

// Freezes the animation timeline, runs the action, seeks the motion it started to its halfway point,
// screenshots, then resumes. Because the timeline is frozen first, the shot is mid-motion no matter
// how slow the machine is. `motionRate` is set per browser context below.
let motionRate
async function midFrame(page, path, action, measure) {
  const previous = motionRate.current()
  await motionRate.set(0)
  await action()
  await page.waitForFunction(() => document.getAnimations().some(a =>
    a.playState !== 'finished' && Number.isFinite(a.effect?.getComputedTiming().endTime)), null, { timeout: 10000 })
  await page.evaluate(() => document.getAnimations().forEach(a => {
    const total = a.effect?.getComputedTiming().endTime
    if (a.playState !== 'finished' && Number.isFinite(total)) { a.pause(); a.currentTime = total / 2 }
  }))
  const value = measure && await measure.locator.evaluate((el, read) => {
    const r = el.getBoundingClientRect()
    return read === 'x' ? r.x : r.height
  }, measure.read)
  if (path) await page.screenshot({ path })
  await page.evaluate(() => document.getAnimations().forEach(a => { if (a.playState === 'paused') a.play() }))
  await motionRate.set(previous)
  return value
}

async function checkAnchorPopup(page, trigger, popup, slot, label, width) {
  await clearFrames(page)
  const anchor = await center(trigger)
  await midFrame(page, shotPath(width, `${label}-1-entering`), () => trigger.click())
  await expect(popup).toBeVisible()
  await frame(page, { kind: 'anchor', slot, property: 'transform', closing: false })
  const opening = await findFrame(page, { kind: 'anchor', slot, property: 'transform', closing: false })
  assert.ok(opening.duration >= 200 && opening.duration <= 240, `${label} enter ${opening.duration}ms in 200-240`)
  assert.equal(opening.scaleX, 1, `${label} does not scale`)
  assert.equal(opening.scaleY, 1, `${label} does not scale`)
  // The popup starts shifted toward its trigger and settles beside it.
  const side = await popup.getAttribute('data-side')
  if (side === 'bottom') assert.ok(opening.y < 0, `${label} enters from the trigger above`)
  else if (side === 'top') assert.ok(opening.y > 0, `${label} enters from the trigger below`)
  else if (side !== 'none') assert.ok(opening.x || opening.y, `${label} has a directional offset`)
  await expect(popup).toHaveCSS('opacity', '1')
  await expect(popup).toHaveCSS('transform', 'none')
  const box = await popup.boundingBox()
  if (side === 'none') {
    // Select aligns its selected item over the trigger, so it fades in place on top of the trigger.
    assert.equal(opening.x, 0)
    assert.equal(opening.y, 0)
    assert.ok(anchor.x >= box.x && anchor.x <= box.x + box.width && anchor.y >= box.y && anchor.y <= box.y + box.height,
      `${label} opens over its trigger`)
  } else {
    const near = Math.min(Math.abs(box.y - anchor.y), Math.abs(box.y + box.height - anchor.y), Math.abs(box.x - anchor.x), Math.abs(box.x + box.width - anchor.x))
    assert.ok(near < page.viewportSize().height / 3, `${label} is placed next to its trigger, not centred`)
  }
  await page.screenshot({ path: shotPath(width, `${label}-2-open`) })
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await findFrame(page, { kind: 'anchor', slot, property: 'opacity', closing: true }))?.duration,
    { message: `${label} exit duration` }).toBe(150)
  await expect(popup).toBeHidden()
}

try {
  for (const width of [1280, 375]) {
    const desktop = width >= 1024
    const context = await browser.newContext({
      viewport: { width, height: 850 }, hasTouch: !desktop, serviceWorkers: 'block',
      recordVideo: { dir: videoTmp, size: { width, height: 850 } },
    })
    const page = await context.newPage()
    await recordTransitions(page)
    // Animations play at 1/4 speed while measuring so a slow machine still catches them mid-way.
    // Durations are read from each animation's own timing, which the playback rate does not change.
    // The rate resets on navigation, so every goto re-applies it.
    const cdp = await context.newCDPSession(page)
    let rate = 0.25
    const setRate = async next => {
      rate = next
      await cdp.send('Animation.enable')
      await cdp.send('Animation.setPlaybackRate', { playbackRate: rate })
    }
    const go = async url => {
      await page.goto(url)
      await setRate(rate)
    }
    await setRate(rate)
    motionRate = { set: setRate, current: () => rate }

    // C1 · dropdown, popover, select (and tooltip on pointer devices).
    await go(`${base}/#/p/mist-tide/group?tab=board`)
    await checkAnchorPopup(page, page.locator('main header').getByRole('button', { name: '更多', exact: true }),
      page.locator('[data-slot="dropdown-menu-content"]'), 'dropdown-menu-content', 'dropdown', width)
    await checkAnchorPopup(page, page.locator('[data-slot="popover-trigger"]').filter({ hasText: 'Bot 槽位' }).first(),
      page.locator('[data-slot="popover-content"]'), 'popover-content', 'popover', width)

    // C1 · dialog (PC) / sheet (phone): fades in from an offset toward the trigger, never scales from the centre.
    await clearFrames(page)
    const create = page.getByRole('button', { name: '新建任务', exact: true })
    const from = await center(create)
    await midFrame(page, shotPath(width, `form-1-entering`), () => create.click())
    const form = page.locator('[data-slot="dialog-content"], [data-slot="sheet-content"]')
    await expect(form).toBeVisible()
    const kind = desktop ? 'dialog' : 'sheet'
    await frame(page, { kind, property: 'transform', closing: false })
    const opening = await findFrame(page, { kind, property: 'transform', closing: false })
    assert.ok(opening.duration >= 200 && opening.duration <= 240, `${kind} enter ${opening.duration}ms`)
    assert.equal(opening.scaleX, 1)
    assert.equal(opening.scaleY, 1)
    const toTrigger = { x: from.x - width / 2, y: from.y - 425 }
    assert.ok(opening.x * toTrigger.x + opening.y * toTrigger.y > 0, `${kind} starts offset toward its trigger`)
    await expect(form).toHaveCSS('opacity', '1')
    await page.screenshot({ path: shotPath(width, `form-2-open`) })

    // C2 · disabled controls do not shrink.
    const submit = form.locator('button[type=submit]')
    await expect(submit).toBeDisabled()
    await submit.dispatchEvent('pointerdown', { button: 0, pointerId: 1, isPrimary: true })
    assert.equal(await scale(submit), 1)
    await expect(submit).not.toHaveAttribute('data-motion-pressed', '')
    await submit.dispatchEvent('pointerup', { button: 0, pointerId: 1, isPrimary: true })
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await findFrame(page, { kind, property: 'opacity', closing: true }))?.duration).toBe(150)
    await expect(form).toHaveCount(0)

    if (desktop) {
      await go(`${base}/#/inbox`)
      const tipTrigger = page.locator('main [data-slot="tooltip-trigger"]').first()
      await clearFrames(page)
      await tipTrigger.hover()
      const tip = page.locator('[data-slot="tooltip-content"]')
      await expect(tip).toBeVisible()
      await frame(page, { kind: 'anchor', slot: 'tooltip-content', property: 'transform', closing: false })
      const tipOpen = await findFrame(page, { kind: 'anchor', slot: 'tooltip-content', property: 'transform', closing: false })
      assert.ok(tipOpen.duration >= 200 && tipOpen.duration <= 240)
      assert.equal(tipOpen.scaleX, 1)
      // Leave only after the enter has finished; leaving mid-way reverses (and shortens) the transition.
      await tip.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
      await page.mouse.move(0, 0)
      await expect.poll(async () => (await findFrame(page, { kind: 'anchor', slot: 'tooltip-content', property: 'opacity', closing: true }))?.duration).toBe(150)
    }

    await go(`${base}/#/settings`)
    await checkAnchorPopup(page, page.locator('[data-slot="select-trigger"]').first(),
      page.locator('[data-slot="select-content"]'), 'select-content', 'select', width)

    // C2 · pointer press shrinks to the press token and recovers; keyboard activation does not.
    await go(`${base}/#/inbox`)
    const chip = page.getByRole('button', { name: /^全部 \(/ })
    await chip.hover()
    await page.mouse.down()
    await expect.poll(() => scale(chip)).toBe(0.97)
    await page.screenshot({ path: shotPath(width, `press-1-down`) })
    await page.mouse.up()
    await expect.poll(() => scale(chip)).toBe(1)
    await page.screenshot({ path: shotPath(width, `press-2-released`) })
    await chip.focus()
    await page.keyboard.down('Space')
    assert.equal(await scale(chip), 1, 'keyboard press keeps scale 1')
    await expect(chip).not.toHaveAttribute('data-motion-pressed', '')
    await page.keyboard.up('Space')
    await page.keyboard.press('Enter')
    assert.equal(await scale(chip), 1)

    // C3 · the tab indicator slides: mid-transition it sits between the old and new tab.
    await go(`${base}/#/settings`)
    const indicator = page.locator('[data-ui-tab-indicator]')
    const target = page.getByRole('tab', { name: '引擎', exact: true })
    // The indicator may still be gliding to the restored tab after load; start from rest.
    await indicator.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    const startX = await indicator.evaluate(el => el.getBoundingClientRect().x)
    const endX = await target.evaluate(el => el.getBoundingClientRect().x)
    await clearFrames(page)
    const midX = await midFrame(page, shotPath(width, `tab-1-sliding`), () => target.click(), { locator: indicator, read: 'x' })
    await expect.poll(async () => (await frames(page)).filter(f => f.kind === 'tab' && f.property === 'translate')
      .some(f => f.duration >= 200 && f.duration <= 240), { message: 'tab indicator slides on the enter tier' }).toBe(true)
    await expect.poll(() => indicator.evaluate(el => Math.round(el.getBoundingClientRect().x))).toBe(Math.round(endX))
    assert.ok(between(midX, startX, endX), `indicator halfway at ${midX}, between ${startX} and ${endX}`)
    await page.screenshot({ path: shotPath(width, `tab-2-settled`) })

    // C4 · folds animate their height (150ms close, 220ms open) and show the full content once open.
    await go(base)
    const toggle = page.locator('main button[aria-controls^="workbench-project-"]').first()
    const fold = page.locator(`[id="${await toggle.getAttribute('aria-controls')}"]`)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const fullHeight = await fold.evaluate(el => el.getBoundingClientRect().height)
    await clearFrames(page)
    await toggle.click()
    await expect.poll(() => fold.evaluate(el => el.getBoundingClientRect().height)).toBe(0)
    const midHeight = await midFrame(page, null, () => toggle.click(), { locator: fold, read: 'height' })
    await expect.poll(() => fold.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(Math.round(fullHeight))
    assert.ok(between(midHeight, 0, fullHeight), `fold halfway at ${midHeight}, between 0 and ${fullHeight}`)
    await expect.poll(async () => (await frames(page)).filter(f => f.kind === 'fold' && f.property === 'grid-template-rows').map(f => f.duration)).toEqual([150, 220])
    await expect.poll(() => fold.evaluate(el => el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0)).toBe(true)

    // C4 · a fold inside a gap container (dispatch card) takes no space closed and grows smoothly.
    await go(`${base}/#/p/mist-tide/group`)
    const batch = page.getByRole('button', { name: /^本批派工/ }).first()
    const panel = page.locator(`[id="${await batch.getAttribute('aria-controls')}"]`)
    await batch.scrollIntoViewIfNeeded()
    const gapClosed = async () => (await panel.boundingBox()).y - ((await batch.boundingBox()).y + (await batch.boundingBox()).height)
    if (await batch.getAttribute('aria-expanded') === 'true') await batch.click()
    await expect(batch).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(() => panel.evaluate(el => el.getBoundingClientRect().height)).toBe(0)
    assert.ok(Math.abs(await gapClosed()) <= 1, 'closed fold adds no gap')
    const cardClosed = await batch.evaluate(el => el.closest('[data-pattern-card]').getBoundingClientRect().height)
    await midFrame(page, shotPath(width, `fold-1-growing`), () => batch.click())
    await expect.poll(() => panel.evaluate(el => el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0)).toBe(true)
    await expect(panel.getByRole('button').first()).toBeVisible()
    assert.ok(await batch.evaluate(el => el.closest('[data-pattern-card]').getBoundingClientRect().height) > cardClosed)
    await page.screenshot({ path: shotPath(width, `fold-2-open`) })

    // C6 · slowed replay for the recording: every animation runs at 1/10 speed so each motion is
    // visible frame by frame in the video; durations were already asserted above from the animation timing.
    await setRate(0.1)
    await go(`${base}/#/p/mist-tide/group?tab=board`)
    await page.locator('main header').getByRole('button', { name: '更多', exact: true }).click()
    await page.waitForTimeout(2600)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(1800)
    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await page.waitForTimeout(2600)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(1800)
    await go(`${base}/#/settings`)
    await page.getByRole('tab', { name: '引擎', exact: true }).click()
    await page.waitForTimeout(2600)
    await go(base)
    await toggle.click()
    await page.waitForTimeout(1800)
    await toggle.click()
    await page.waitForTimeout(2600)
    await go(`${base}/#/inbox`)
    await chip.hover()
    await page.mouse.down()
    await page.waitForTimeout(1200)
    await page.mouse.up()
    await page.waitForTimeout(1200)
    await setRate(1)

    // C5 · reduced motion: no movement, no scale, content visible at once.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await go(`${base}/#/p/mist-tide/group?tab=board`)
    await page.locator('main header').getByRole('button', { name: '更多', exact: true }).click()
    const menu = page.locator('[data-slot="dropdown-menu-content"]')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveCSS('transform', 'none')
    await expect(menu).toHaveCSS('opacity', '1')
    assert.equal(await menu.evaluate(el => el.getAnimations().length), 0)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await expect(form).toBeVisible()
    assert.deepEqual(await form.evaluate(el => [getComputedStyle(el).transform, getComputedStyle(el).opacity, el.getAnimations().length]), ['none', '1', 0])
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await go(`${base}/#/inbox`)
    await chip.hover()
    await page.mouse.down()
    assert.equal(await scale(chip), 1)
    await page.mouse.up()
    await go(`${base}/#/settings`)
    await page.getByRole('tab', { name: '引擎', exact: true }).click()
    assert.equal(await indicator.evaluate(el => el.getAnimations().length), 0)
    await go(base)
    await toggle.click()
    assert.equal(await fold.evaluate(el => el.getBoundingClientRect().height), 0)
    await toggle.click()
    assert.ok(await fold.evaluate(el => el.clientHeight === el.firstElementChild.scrollHeight && el.clientHeight > 0))
    assert.equal(await fold.evaluate(el => el.getAnimations().length), 0)

    const video = page.video()
    await context.close()
    await video.saveAs(join(evidence, `t715-${device(width)}-recording.webm`))
    console.log(`ok t715-motion-overlay ${width}`)
  }
  console.log(`ok t715-motion-overlay (evidence: ${evidence})`)
} finally {
  await browser.close()
  preview.close()
  rmSync(videoTmp, { recursive: true, force: true })
}
