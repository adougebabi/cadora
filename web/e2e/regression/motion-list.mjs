// cadora: T-713 C10 C11 C12 C13, T-753 C2
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { previewBase } from '../preview-base.mjs'
import { mockScenarioUrl } from '../mock-scenarios.mjs'

const preview = await previewBase()
const { base } = preview
const browser = await chromium.launch()

try {
  for (const width of [1280, 375]) {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion, serviceWorkers: 'block' })
      await page.goto(mockScenarioUrl(base, 'inbox-list'))
      const content = page.locator('.inbox-content')
      const blocks = content.locator('[data-slot=skeleton]')
      await expect(blocks.first(), '收件箱 mock 场景 inbox-list 未显示加载骨架').toBeVisible()
      const styles = await blocks.evaluateAll(nodes => nodes.map(el => {
        const style = getComputedStyle(el)
        return { height: el.getBoundingClientRect().height, name: style.animationName, duration: style.animationDuration }
      }))
      assert.ok(styles.length >= 4)
      assert.ok(styles.every(block => block.height > 0 && block.height === styles[0].height))
      assert.deepEqual([...new Set(styles.map(block => block.name))],
        [reducedMotion === 'reduce' ? 'none' : 'ui-skeleton-shimmer'])
      if (reducedMotion !== 'reduce') {
        const sweep = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-motion-sweep').trim())
        const ms = value => parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000)
        assert.ok(styles.every(block => ms(block.duration) === ms(sweep)), `skeleton ${styles[0].duration} vs --ui-motion-sweep ${sweep}`)
      }

      const old = page.locator('#inbox-group-decisions')
      const selected = page.locator('#inbox-group-exceptions')
      await expect(content.getByText('验收待办 1：确认交付批次', { exact: true }),
        '缺少 mock 场景 inbox-list：未渲染收件箱验收待办').toBeVisible()
      await expect(old).toBeVisible()
      await expect(blocks).toHaveCount(0)
      const cards = content.locator('.inbox-group li:visible')
      assert.ok(await cards.count() > 6, 'fixture must exercise the cap')
      assert.ok(await page.locator('main').evaluate(main => main.scrollHeight > main.clientHeight),
        'inbox-list 场景的收件箱列表应超过一屏')
      const animated = content.locator('[data-motion-stagger]')
      await expect(animated).toHaveCount(reducedMotion === 'reduce' ? 0 : 6)
      if (reducedMotion === 'reduce') {
        assert.equal(await content.locator('li').evaluateAll(nodes =>
          nodes.flatMap(el => el.getAnimations()).filter(animation => animation.animationName === 'ui-list-enter').length), 0)
      } else {
        const delays = await animated.evaluateAll(nodes => nodes.map(el => parseFloat(getComputedStyle(el).animationDelay)))
        assert.equal(delays[0], 0)
        assert.ok(delays.slice(1).every((delay, index) => delay > delays[index]))
        const direct = content.locator('.inbox-group li:visible:not([data-motion-stagger])').first()
        await expect(direct).toHaveCSS('opacity', '1')
      }

      const chip = page.getByRole('button', { name: /^异常与卡住/ })
      await chip.click()
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      await expect(content).toHaveAttribute('aria-busy', 'true')
      await expect(old).toBeVisible()
      await expect(blocks).toHaveCount(0)
      await expect(content).toHaveAttribute('aria-busy', 'false')
      await expect(old).toHaveCount(0)
      await expect(selected).toBeVisible()
      await page.close()
    }
  }
  console.log('ok motion-list')
} finally {
  await browser.close()
  preview.close()
}
