// cadora: T-621 C2
import { chromium, expect } from '@playwright/test'

const base = (process.env.BASE_URL_PREVIEW || process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '')
const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })

try {
  for (const width of [1280, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/#/p/cadora/pm`)
    const log = page.getByRole('log')
    const composer = page.getByTestId('composer-frame')
    const quotedBubble = log.locator('[data-message-id="cad-quote-pm"] [data-slot="message-bubble"]')
    await expect(log.locator('[data-message-id]').first()).toBeVisible()
    await expect(composer).toBeVisible()
    await expect(quotedBubble).toBeVisible()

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
        return { left, right, inputLeft: input.left, inputRight: input.right }
      }
      scrollport.scrollTop = scrollport.scrollHeight
      const bottom = sample()
      scrollport.scrollTop = 0
      await new Promise(requestAnimationFrame)
      return { bottom, top: sample() }
    })

    for (const [position, edges] of [['start', geometry.top], ['end', geometry.bottom]]) {
      expect(edges.inputLeft, `${width}px ${position}: composer and feed left edges`).toBe(edges.left)
      expect(edges.inputRight, `${width}px ${position}: composer and feed right edges`).toBe(edges.right)
    }
    const bubbleRight = await quotedBubble.evaluate(el => el.getBoundingClientRect().right)
    expect(bubbleRight, `${width}px right-aligned messages reach the composer edge`).toBe(geometry.top.inputRight)
    await page.close()
  }
} finally {
  await browser.close()
}
