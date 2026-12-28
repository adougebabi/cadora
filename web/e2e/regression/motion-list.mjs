// cadora: T-713 C10 C11 C12 C13, T-753 C2
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'
import { mockScenarioUrl } from '../mock-scenarios.mjs'
import { waitDiagnostics } from './support/wait-diagnostics.mjs'

const require = createRequire(import.meta.url)
const launch = require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs')

const preview = await previewBase(process.argv[2] || process.env.BASE_URL_PREVIEW)
const { base } = preview
const timeout = 10_000
const browser = await launch({ timeout }).catch(error => {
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
      const exceptions = page.locator('#inbox-group-exceptions')
      const selected = content.getByTestId('inbox-handled')
      await step(content.getByText('验收待办 1：确认交付批次', { exact: true }), target =>
        expect(target, '缺少 mock 场景 inbox-list：未渲染收件箱验收待办').toBeVisible())
      await step(old, target => expect(target).toBeVisible())
      await step(blocks, target => expect(target).toHaveCount(0))
      const cards = content.locator('.inbox-group li:visible')
      assert.ok(await cards.count() > 6, 'fixture must exercise the cap')
      assert.ok(await step(page.getByRole('main'), target => target.evaluate(main => main.scrollHeight > main.clientHeight)),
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

      await step(exceptions, target => expect(target).toBeVisible())
      const handled = page.getByRole('tab', { name: /^已处理 / })
      // Observe the pending render before clicking. A slow Playwright round trip can return after the refetch.
      const pending = await step(content, target => target.evaluateHandle(element => {
        const inbox = element.closest('.inbox-page')
        const state = { snapshot: null }
        const observer = new MutationObserver(() => {
          if (element.getAttribute('aria-busy') !== 'true') {
            if (state.snapshot) observer.disconnect()
            return
          }
          state.snapshot = {
            busy: element.getAttribute('aria-busy'),
            selected: inbox.querySelector('[role="tab"][aria-label^="已处理 "]')?.getAttribute('aria-selected'),
            oldVisible: element.querySelector('#inbox-group-decisions')?.checkVisibility() ?? false,
            skeletons: element.querySelectorAll('[data-slot="skeleton"]').length,
          }
        })
        observer.observe(inbox, { attributes: true, childList: true, subtree: true })
        return state
      }))
      await step(handled, target => target.click())
      await step(content, () => expect.poll(() => pending.evaluate(state => state.snapshot), {
        timeout, message: '切换到已处理时，必须选中该页签并在刷新期间保留旧组，且不显示骨架',
      }).toEqual({ busy: 'true', selected: 'true', oldVisible: true, skeletons: 0 }))
      await step(handled, target => expect(target).toHaveAttribute('aria-selected', 'true'))
      await step(blocks, target => expect(target).toHaveCount(0))
      await step(content, target => expect(target).toHaveAttribute('aria-busy', 'false'))
      await step(old, target => expect(target).toHaveCount(0))
      await step(exceptions, target => expect(target).toHaveCount(0))
      await step(selected.getByText('展区归档索引已更新', { exact: true }), target => expect(target).toBeVisible())
      await page.close()
    }
  }
  console.log('ok motion-list')
} finally {
  await browser.close()
  preview.close()
}
