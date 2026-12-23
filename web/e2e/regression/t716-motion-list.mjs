// cadora: T-716 C1 C2 C3 C4
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'

const preview = await previewBase()
const { base } = preview
const limit = 6
const src = new URL('../../src/', import.meta.url).pathname

// C2: no caller resizes a skeleton block's height; widths only.
const files = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? files(path) : /\.tsx$/.test(name) ? [path] : []
})
for (const file of files(src)) {
  for (const tag of readFileSync(file, 'utf8').match(/<Skeleton\b[^>]*>/g) ?? []) {
    assert.ok(!/\b(h|size|min-h|max-h)-|style=/.test(tag), `${file.replace(src, '')} resizes a skeleton: ${tag}`)
  }
}

// Every keyframe that animates background-position is the single shared sweep.
const sweepKeyframes = page => page.evaluate(() => {
  const names = new Set()
  const walk = rules => {
    for (const rule of rules) {
      if (rule instanceof CSSKeyframesRule) {
        if ([...rule.cssRules].some(frame => /background-position/.test(frame.cssText))) names.add(rule.name)
      } else if (rule.cssRules) walk(rule.cssRules)
    }
  }
  for (const sheet of document.styleSheets) walk(sheet.cssRules)
  return [...names]
})

const entering = page => page.evaluate(() => document.getAnimations()
  .filter(animation => animation.animationName === 'ui-list-enter').length)

const browser = await chromium.launch()
try {
  for (const width of [1280, 375]) {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const reduce = reducedMotion === 'reduce'
      const label = `${width}px ${reducedMotion}`
      const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion, serviceWorkers: 'block' })

      // C2 / C4: skeleton blocks are equal height and run the one shared sweep (none under reduce).
      await page.goto(`${base}/?motion-list=slow#/inbox`)
      const content = page.locator('.inbox-content')
      const blocks = page.locator('[data-slot=skeleton]')
      await expect(content.locator('[data-slot=skeleton]').first()).toBeVisible()
      assert.deepEqual(await sweepKeyframes(page), ['ui-skeleton-shimmer'], `${label}: more than one sweep implementation`)
      const skeletons = await blocks.evaluateAll(nodes => nodes.filter(el => el.getClientRects().length).map(el => {
        const style = getComputedStyle(el)
        return { height: el.getBoundingClientRect().height, name: style.animationName, duration: style.animationDuration, timing: style.animationTimingFunction }
      }))
      const tokens = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement)
        return { sweep: root.getPropertyValue('--ui-motion-sweep').trim(), easing: root.getPropertyValue('--ui-motion-sweep-easing').trim() }
      })
      const ms = value => parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000)
      assert.ok(skeletons.length >= 4, `${label}: expected the inbox skeleton`)
      assert.ok(skeletons.every(block => block.height > 0 && block.height === skeletons[0].height),
        `${label}: skeleton heights differ ${skeletons.map(block => block.height)}`)
      for (const block of skeletons) {
        assert.equal(block.name, reduce ? 'none' : 'ui-skeleton-shimmer', `${label}: skeleton animation`)
        if (!reduce) {
          assert.equal(ms(block.duration), ms(tokens.sweep), `${label}: skeleton duration`)
          assert.equal(block.timing, tokens.easing, `${label}: skeleton easing`)
        }
      }

      // C1 / C4: at most six entries animate, staggered; the rest are shown directly.
      await expect(content.locator('[data-slot=skeleton]')).toHaveCount(0)
      const rows = content.locator('li:visible')
      assert.ok(await rows.count() > limit, `${label}: fixture must exceed the cap`)
      const animated = page.locator('[data-motion-stagger]')
      await expect(animated).toHaveCount(reduce ? 0 : limit)
      if (reduce) assert.equal(await entering(page), 0, `${label}: list entry animates under reduce`)
      else {
        const delays = await animated.evaluateAll(nodes => nodes.map(el => parseFloat(getComputedStyle(el).animationDelay)))
        assert.equal(delays[0], 0)
        assert.ok(delays.slice(1).every((delay, index) => delay > delays[index]), `${label}: delays not staggered ${delays}`)
        await expect(content.locator('li:visible:not([data-motion-stagger])').first()).toHaveCSS('opacity', '1')
      }

      // C3: switching the filter keeps the old list until the new data arrives.
      const old = page.locator('#inbox-group-decisions')
      const chip = page.getByRole('button', { name: /^异常与卡住/ })
      await chip.click()
      await expect(content).toHaveAttribute('aria-busy', 'true')
      const pending = await content.evaluate(el => ({
        old: !!el.querySelector('#inbox-group-decisions'),
        rows: el.querySelectorAll('li').length,
        skeleton: el.querySelectorAll('[data-slot=skeleton]').length,
      }))
      assert.ok(pending.old && pending.rows > 0 && pending.skeleton === 0, `${label}: list emptied while loading ${JSON.stringify(pending)}`)
      await expect(content).toHaveAttribute('aria-busy', 'false')
      await expect(old).toHaveCount(0)
      await expect(page.locator('#inbox-group-exceptions')).toBeVisible()
      assert.ok(await page.locator('[data-motion-stagger]').count() <= (reduce ? 0 : limit))

      // C1 / C4 on the other lists: workbench and task board.
      for (const route of ['#/', '#/p/mist-tide/group?tab=board']) {
        await page.goto(`${base}/${route}`)
        await expect(page.locator('main')).toBeVisible()
        await page.waitForLoadState('networkidle')
        const count = await page.locator('[data-motion-stagger]').count()
        assert.ok(reduce ? count === 0 : count <= limit, `${label} ${route}: ${count} entries animate`)
        if (reduce) assert.equal(await entering(page), 0, `${label} ${route}: list entry animates under reduce`)
      }
      await page.close()
    }
  }
  console.log('ok t716-motion-list')
} finally {
  await browser.close()
  preview.close()
}
