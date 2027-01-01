// Cadora reading targets: real PM and group routes, without the prototype lab.
// cadora-routes: /p/cadora/pm /p/cadora/group
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { launchBrowser, previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const browser = await launchBrowser()
try {
  for (const width of [1360, 390, 320, 768]) {
    const touch = width <= 768
    const links = []
    for (const [channel, id] of [
      ['pm', 'cad-p4'],
      ['group', 'cad-g-refs'],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: touch,
        colorScheme: width === 320 ? 'dark' : 'light',
        reducedMotion: 'reduce',
      })
      try {
        await page.goto(`${base}/#/p/cadora/${channel}`)
        const log = page.getByRole('log')
        const row = log.locator(`[data-message-id="${id}"]`)
        const link = row.locator('[data-slot="message-bubble"] [data-task-chip="T-91048"]')
        await expect(link).toBeVisible()
        await link.evaluate((el) => {
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true }))
          el.scrollIntoView({ block: 'center', behavior: 'instant' })
        })
        await page.evaluate(() => document.fonts.ready)
        const label = channel + ' ' + width
        await expect(link, label).toHaveCSS('text-decoration-line', 'underline')
        await expect(link, label).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(link.locator('span[aria-hidden]')).toBeHidden()
        const style = await link.evaluate((el) => {
          const s = getComputedStyle(el)
          const p = getComputedStyle(el.closest('p'))
          return { color: s.color, underline: s.textUnderlineOffset, size: p.fontSize, line: p.lineHeight }
        })
        console.log(label, style)
        assert.equal(style.size, '15px', label)
        assert.ok(Math.abs(parseFloat(style.line) - 25.8) < 0.1, label + ' paragraph leading')
        if (touch && channel === 'group') {
          const retry = log.locator('[data-message-id="cad-g5"] [data-bot-bubble] [data-task-chip="T-91049"]')
          await expect(retry).toHaveCSS('text-decoration-line', 'underline')
          await expect(retry).toHaveCSS('color', style.color)
        }
        links.push(style)
        const head = log.locator('[data-slot="message-head"]').first()
        await expect(head).toBeAttached()
        assert.equal(await head.evaluate((el) => getComputedStyle(el, '::after').height), '1px', label)
        assert.ok(await log.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), label + ' horizontal fit')
        if (touch) await link.tap()
        else {
          await link.focus()
          await link.press('Enter')
        }
        await page.waitForURL('**/task/T-91048', { timeout: 7000 })
      } finally {
        await page.close()
      }
    }
    assert.deepEqual(links[0], links[1], width + 'px: same PM and group link style')
  }
} finally {
  await browser.close()
}
