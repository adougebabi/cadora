// cadora: T-713 C10 C11 C12 C13, T-753 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'
import { mockScenarioUrl } from '../mock-scenarios.mjs'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const preview = await previewBase()
const { base } = preview
const timeout = 10_000
const browser = await chromium.launch({ timeout }).catch(error => {
  preview.close()
  throw error
})

async function readSkeletonRows(content, step) {
  // ListSkeleton renders four rows of two text placeholders, with no avatar in the inbox.
  const rows = content.locator(':scope > [aria-busy="true"] > div').filter({ has: content.page().locator('[data-slot="skeleton"]') })
  let snapshot
  await step(rows, target => expect.poll(async () => {
    snapshot = await target.evaluateAll(elements => elements.map(row => ({
      height: row.getBoundingClientRect().height,
      blocks: [...row.querySelectorAll('[data-slot="skeleton"]')].map(block => {
        const style = getComputedStyle(block)
        return { height: block.getBoundingClientRect().height, name: style.animationName, duration: style.animationDuration }
      }),
    })))
    return snapshot.map(row => row.blocks.length)
  }, { timeout, message: 'inbox-list 应同时渲染四行加载骨架，每行两段文本占位' }).toEqual([2, 2, 2, 2]))
  return snapshot
}

try {
  for (const width of [1280, 375]) {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion, serviceWorkers: 'block' })
      const step = waitDiagnostics(page, timeout)
      await step(mockScenarioUrl(base, 'inbox-list'), url => page.goto(url))
      const content = page.locator('.inbox-content')
      const blocks = content.locator('[data-slot=skeleton]')
      const rows = await readSkeletonRows(content, step)
      const styles = rows.flatMap(row => row.blocks)
      const rowHeights = rows.map(row => row.height)
      const blockHeights = styles.map(block => block.height)
      assert.ok(rowHeights.every(height => height > 0 && height === rowHeights[0]), `骨架行必须等高且大于零，实测 ${rowHeights}`)
      assert.ok(blockHeights.every(height => height > 0 && height === blockHeights[0]), `文本占位块必须等高且大于零，实测 ${blockHeights}`)
      assert.deepEqual([...new Set(styles.map(block => block.name))],
        [reducedMotion === 'reduce' ? 'none' : 'ui-skeleton-shimmer'])
      if (reducedMotion !== 'reduce') {
        const sweep = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-motion-sweep').trim())
        const ms = value => parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000)
        assert.ok(styles.every(block => ms(block.duration) === ms(sweep)), `skeleton ${styles[0].duration} vs --ui-motion-sweep ${sweep}`)
      }

      const old = page.locator('#inbox-group-decisions')
      const selected = page.locator('#inbox-group-exceptions')
      await step(content.getByText('验收待办 1：确认交付批次', { exact: true }), target =>
        expect(target, '缺少 mock 场景 inbox-list：未渲染收件箱验收待办').toBeVisible())
      await step(old, target => expect(target).toBeVisible())
      await step(blocks, target => expect(target).toHaveCount(0))
      const cards = content.locator('.inbox-group li:visible')
      assert.ok(await cards.count() > 6, 'fixture must exercise the cap')
      assert.ok(await page.locator('main').evaluate(main => main.scrollHeight > main.clientHeight),
        'inbox-list 场景的收件箱列表应超过一屏')
      const animated = content.locator('[data-motion-stagger]')
      await step(animated, target => expect(target).toHaveCount(reducedMotion === 'reduce' ? 0 : 6))
      if (reducedMotion === 'reduce') {
        assert.equal(await content.locator('li').evaluateAll(nodes =>
          nodes.flatMap(el => el.getAnimations()).filter(animation => animation.animationName === 'ui-list-enter').length), 0)
      } else {
        const delays = await animated.evaluateAll(nodes => nodes.map(el => parseFloat(getComputedStyle(el).animationDelay)))
        assert.equal(delays[0], 0)
        assert.ok(delays.slice(1).every((delay, index) => delay > delays[index]))
        const direct = content.locator('.inbox-group li:visible:not([data-motion-stagger])').first()
        await step(direct, target => expect(target).toHaveCSS('opacity', '1'))
      }

      const chip = page.getByRole('button', { name: /^异常与卡住/ })
      await step(chip, target => target.click())
      await step(chip, target => expect(target).toHaveAttribute('aria-pressed', 'true'))
      await step(content, target => expect(target).toHaveAttribute('aria-busy', 'true'))
      await step(old, target => expect(target).toBeVisible())
      await step(blocks, target => expect(target).toHaveCount(0))
      await step(content, target => expect(target).toHaveAttribute('aria-busy', 'false'))
      await step(old, target => expect(target).toHaveCount(0))
      await step(selected, target => expect(target).toBeVisible())
      await page.close()
    }
  }
  console.log('ok motion-list')
} finally {
  await browser.close()
  preview.close()
}
