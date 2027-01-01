// cadora: T-621 C2
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })

try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/pm`)
    const log = page.getByRole('log')
    const composer = page.getByTestId('composer-frame')
    await expect(log.locator('[data-message-id]').first()).toBeVisible()
    await expect(composer).toBeVisible()

    const geometry = await log.evaluate(async list => {
      let scrollport = list.parentElement
      while (scrollport && !(getComputedStyle(scrollport).overflowY === 'auto' && scrollport.scrollHeight > scrollport.clientHeight)) {
        scrollport = scrollport.parentElement
      }
      if (!scrollport) throw new Error('Expected an overflowing PM message feed')
      const frame = list.closest('[data-chat-layout="pm"]').querySelector('[data-testid="composer-frame"]')
      const sample = () => {
        const { left, right } = list.getBoundingClientRect()
        const input = frame.getBoundingClientRect()
        return { left, right, inputLeft: input.left, inputRight: input.right, inputTop: input.top }
      }
      scrollport.scrollTop = scrollport.scrollHeight
      await new Promise(requestAnimationFrame)
      const bottom = { ...sample(), lastBottom: [...list.querySelectorAll('[data-message-id]')].at(-1).getBoundingClientRect().bottom }
      scrollport.scrollTop = 0
      await new Promise(requestAnimationFrame)
      return { bottom, top: sample() }
    })

    for (const [position, edges] of [['start', geometry.top], ['end', geometry.bottom]]) {
      expect(edges.inputLeft, `${width}px ${position}: composer and feed left edges`).toBe(edges.left)
      expect(edges.inputRight, `${width}px ${position}: composer and feed right edges`).toBe(edges.right)
    }
    // The composer floats over the feed, which keeps enough room at its end for the last message.
    expect(geometry.bottom.lastBottom, `${width}px: the last message ends above the composer`).toBeLessThanOrEqual(geometry.bottom.inputTop + 1)
    await page.close()
  }
} finally {
  await browser.close()
}
