// cadora: T-615 C1
// cadora: T-615 C5
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

export async function runComposerSendButtonTest(rawBase) {
  const base = rawBase.replace(/\/$/, '')
  const widths = [390, 500, 768, 1280, 1440]
  const routes = ['/p/cadora/group', '/p/cadora/pm']

  const browser = await chromium.launch()
  try {
    for (const route of routes) {
    for (const width of widths) {
      const mobile = width < 768
      const page = await browser.newPage({
        viewport: { width, height: mobile ? 844 : 1000 },
        hasTouch: mobile,
        reducedMotion: 'reduce',
      })
      await page.goto(`${base}/#${route}`)
      await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 10000 })

      const frame = page.getByTestId('composer-frame')
      const textarea = frame.locator('textarea')
      const sendBtn = frame.locator('button[type="submit"]')

      await expect(frame).toBeVisible()
      await expect(textarea).toHaveAttribute('placeholder', /.+/)

      // C5: Empty state keeps send button disabled; whitespace-only stays disabled
      await expect(textarea).toHaveValue('')
      await expect(sendBtn).toBeDisabled()
      await textarea.fill('   ')
      await expect(sendBtn).toBeDisabled()

      // Type message -> send button becomes enabled
      await textarea.fill('回归测试发送按钮')
      await expect(sendBtn).toBeEnabled()

      // C1, C2, C4: Containment, height, corner radius & padding parity, mobile touch target
      const metrics = await frame.evaluate((el) => {
        const ta = el.querySelector('textarea')
        const add = el.querySelector('button[type="button"]')
        const send = el.querySelector('button[type="submit"]')
        const rFrame = el.getBoundingClientRect()
        const rTa = ta.getBoundingClientRect()
        const rAdd = add.getBoundingClientRect()
        const rSend = send.getBoundingClientRect()
        const csFrame = getComputedStyle(el)
        const csAdd = getComputedStyle(add)
        const csSend = getComputedStyle(send)

        const frameRadius = Math.min(parseFloat(csFrame.borderTopRightRadius) || 0, rFrame.width / 2, rFrame.height / 2)
        const sendRadius = Math.min(parseFloat(csSend.borderTopRightRadius) || 0, rSend.width / 2, rSend.height / 2)
        const addRadius = Math.min(parseFloat(csAdd.borderTopRightRadius) || 0, rAdd.width / 2, rAdd.height / 2)
        const borderTop = parseFloat(csFrame.borderTopWidth) || 0
        const borderRight = parseFloat(csFrame.borderRightWidth) || 0
        const borderBottom = parseFloat(csFrame.borderBottomWidth) || 0

        // Check corner-arc containment when the button's corner sits inside the frame's corner region
        const inTopRightCorner = (rSend.top + sendRadius) < (rFrame.top + frameRadius) && (rSend.right - sendRadius) > (rFrame.right - frameRadius)
        const inBottomRightCorner = (rSend.bottom - sendRadius) > (rFrame.bottom - frameRadius) && (rSend.right - sendRadius) > (rFrame.right - frameRadius)
        const trDist = inTopRightCorner
          ? Math.hypot(
              (rFrame.right - frameRadius) - (rSend.right - sendRadius),
              (rFrame.top + frameRadius) - (rSend.top + sendRadius),
            ) + sendRadius
          : 0
        const brDist = inBottomRightCorner
          ? Math.hypot(
              (rFrame.right - frameRadius) - (rSend.right - sendRadius),
              (rFrame.bottom - frameRadius) - (rSend.bottom - sendRadius),
            ) + sendRadius
          : 0

        return {
          rFrame: { top: rFrame.top, bottom: rFrame.bottom, left: rFrame.left, right: rFrame.right, height: rFrame.height },
          rTa: { top: rTa.top, bottom: rTa.bottom, left: rTa.left, right: rTa.right, height: rTa.height },
          rSend: { top: rSend.top, bottom: rSend.bottom, left: rSend.left, right: rSend.right, width: rSend.width, height: rSend.height },
          frameRadius,
          sendRadius,
          addRadius,
          trDist,
          brDist,
          innerTopRightRadius: frameRadius - Math.max(borderTop, borderRight),
          innerBottomRightRadius: frameRadius - Math.max(borderBottom, borderRight),
          sendPad: `${csSend.paddingTop} ${csSend.paddingRight} ${csSend.paddingBottom} ${csSend.paddingLeft}`,
          addPad: `${csAdd.paddingTop} ${csAdd.paddingRight} ${csAdd.paddingBottom} ${csAdd.paddingLeft}`,
        }
      })

      const label = `${route}@${width}`
      assert.ok(metrics.rSend.top >= metrics.rFrame.top && metrics.rSend.bottom <= metrics.rFrame.bottom, `${label}: send button vertically inside frame`)
      assert.ok(metrics.rSend.left >= metrics.rFrame.left && metrics.rSend.right <= metrics.rFrame.right, `${label}: send button horizontally inside frame`)
      if (width <= 768) assert.ok(metrics.rSend.height <= metrics.rTa.height + 0.5, `${label}: send button not taller than textarea (${metrics.rSend.height} vs ${metrics.rTa.height})`)
      assert.ok(metrics.trDist <= metrics.innerTopRightRadius + 0.5, `${label}: send button top-right corner fits inside frame corner (${metrics.trDist.toFixed(2)} <= ${metrics.innerTopRightRadius})`)
      assert.ok(metrics.brDist <= metrics.innerBottomRightRadius + 0.5, `${label}: send button bottom-right corner fits inside frame corner (${metrics.brDist.toFixed(2)} <= ${metrics.innerBottomRightRadius})`)
      // Phones: send and + share one 44px size. PC follows Cadora Iris (34px + / tools, 40px send).
      if (width <= 768) assert.equal(metrics.sendRadius, metrics.addRadius, `${label}: send button radius matches + button radius`)
      assert.equal(metrics.sendPad, metrics.addPad, `${label}: send button padding matches + button padding`)

      if (width <= 768) {
        assert.ok(metrics.rSend.width >= 44 && metrics.rSend.height >= 44, `${label}: mobile touch target >= 44x44`)
      } else {
        // C5 (Cadora Iris): PC composer is one row; the 40x40 send button sits right of the textarea.
        assert.ok(metrics.rSend.left >= metrics.rTa.right - 1, `${label}: PC send button sits right of the textarea`)
        assert.ok(metrics.rSend.top < metrics.rTa.bottom && metrics.rSend.bottom > metrics.rTa.top, `${label}: PC send button shares the textarea row`)
        assert.equal(Math.round(metrics.rSend.height), 40, `${label}: PC send button height remains 40px`)
      }

      // C3: Keyboard focus-visible ring is visible and fits within frame without overlapping textarea
      await textarea.focus()
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Tab')
        if (await sendBtn.evaluate((el) => document.activeElement === el)) break
      }
      await expect(sendBtn).toBeFocused()
      const focusMetrics = await frame.evaluate((el) => {
        const ta = el.querySelector('textarea')
        const send = el.querySelector('button[type="submit"]')
        const rFrame = el.getBoundingClientRect()
        const rTa = ta.getBoundingClientRect()
        const rSend = send.getBoundingClientRect()
        const cs = getComputedStyle(send)
        const outlineW = cs.outlineStyle !== 'none' ? parseFloat(cs.outlineWidth) || 0 : 0
        const outlineOff = parseFloat(cs.outlineOffset) || 0
        const ringExtent = outlineW + Math.max(0, outlineOff)
        return {
          outlineStyle: cs.outlineStyle,
          outlineW,
          ringExtent,
          topClear: rSend.top - rFrame.top,
          bottomClear: rFrame.bottom - rSend.bottom,
          rightClear: rFrame.right - rSend.right,
          leftClear: rSend.left - rTa.right,
        }
      })
      assert.ok(focusMetrics.outlineStyle !== 'none' && focusMetrics.outlineW >= 2, `${label}: focus-visible outline is visible`)
      assert.ok(focusMetrics.topClear >= focusMetrics.ringExtent - 0.5, `${label}: top focus ring fits inside frame`)
      assert.ok(focusMetrics.bottomClear >= focusMetrics.ringExtent - 0.5, `${label}: bottom focus ring fits inside frame`)
      assert.ok(focusMetrics.rightClear >= focusMetrics.ringExtent - 0.5, `${label}: right focus ring fits inside frame`)
      assert.ok(focusMetrics.leftClear >= focusMetrics.ringExtent - 0.5, `${label}: focus ring does not overlap textarea`)

      // C5: Enter sends message, clears textarea, and disables send button again
      const log = page.locator('[role="log"]')
      await textarea.focus()
      await textarea.press('Enter')
      await expect(textarea).toHaveValue('')
      await expect(sendBtn).toBeDisabled()
      // A new turn replaces stale PM placeholders, so the count can stay flat; the sent text must show in the log.
      await expect(log.getByText('回归测试发送按钮').last(), `${label}: sent message appears`).toBeVisible()

      await page.close()
    }
  }
  console.log('t615-composer-send-button: ok')
  } finally {
    await browser.close()
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await runComposerSendButtonTest(previewUrl())
}
