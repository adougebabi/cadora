// cadora: T-683 C6
// @ panel at 390 / 768 / 1280: sits above the composer frame without covering it or the send button, no page-level
// horizontal overflow, tap targets big enough; keyboard works and IME composition (isComposing) does not drive it.
// Usage: node web/e2e/regression/t665-mention-layout.mjs <preview url>
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] ?? process.env.BASE_URL_PREVIEW ?? '').replace(/\/$/, '')
if (!base) {
  console.error('usage: node t665-mention-layout.mjs <preview url>')
  process.exit(2)
}
const shots = join(fileURLToPath(new URL('../../../', import.meta.url)), 'artifacts', 'T-683')
mkdirSync(shots, { recursive: true })

const browser = await chromium.launch()
try {
  for (const width of [390, 768, 1280]) {
    const mobile = width <= 768
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 1000 }, hasTouch: width < 768, reducedMotion: 'reduce' })
    const page = await context.newPage()
    await page.goto(`${base}/#/p/cadora/group`)
    await page.locator('[data-message-id]').first().waitFor({ state: 'visible', timeout: 15000 })
    const frame = page.getByTestId('composer-frame')
    const box = frame.locator('textarea')
    const panel = page.getByTestId('mention-panel')
    const options = panel.locator('[role=option]')
    await box.click()
    await box.pressSequentially('@')
    await expect(options.first()).toBeVisible()
    await page.screenshot({ path: join(shots, `t665-panel-${width}.png`) })

    const m = await page.evaluate(() => {
      const r = (el) => el.getBoundingClientRect().toJSON()
      const frameEl = document.querySelector('[data-testid=composer-frame]')
      const panelEl = document.querySelector('[data-testid=mention-panel]')
      const send = frameEl.querySelector('button[type=submit]')
      const s = r(send)
      const hit = document.elementFromPoint(s.x + s.width / 2, s.y + s.height / 2)
      const doc = document.scrollingElement
      return {
        frame: r(frameEl), panel: r(panelEl), send: s,
        sendHit: !!hit && send.contains(hit),
        overflow: doc.scrollWidth - doc.clientWidth,
        optionHeights: [...panelEl.querySelectorAll('[role=option]')].map((o) => o.getBoundingClientRect().height),
        vw: window.innerWidth,
      }
    })
    assert.ok(m.panel.bottom <= m.frame.top + 0.5, `${width}: panel must end above the composer frame (${m.panel.bottom} > ${m.frame.top})`)
    assert.ok(m.panel.left >= -0.5 && m.panel.right <= m.vw + 0.5, `${width}: panel leaves the viewport`)
    assert.ok(Math.abs(m.panel.left - m.frame.left) < 1 && Math.abs(m.panel.width - m.frame.width) < 1, `${width}: panel should line up with the composer frame`)
    assert.ok(m.sendHit, `${width}: the send button must stay visible and clickable with the panel open`)
    assert.ok(m.overflow <= 0, `${width}: horizontal overflow ${m.overflow}px`)
    const minTap = mobile ? 44 : 32
    for (const h of m.optionHeights) assert.ok(h >= minTap - 0.5, `${width}: option height ${h} < ${minTap}`)

    // Keyboard: ↓ moves, Enter picks, Esc closes without clearing the text.
    await box.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await box.press('Enter')
    await expect(panel).toBeHidden()
    const capsule = page.getByTestId('mention-selected')
    await expect(capsule).toBeVisible()
    const remove = capsule.getByRole('button')
    const rb = await remove.boundingBox()
    assert.ok(rb.width >= minTap - 0.5 && rb.height >= minTap - 0.5, `${width}: remove target ${rb.width}x${rb.height} < ${minTap}`)
    const sendBox = await frame.locator('button[type=submit]').boundingBox()
    assert.ok(sendBox.x + sendBox.width <= width, `${width}: send button pushed off screen`)
    await page.screenshot({ path: join(shots, `t665-capsule-${width}.png`) })
    await box.pressSequentially(' @')
    await expect(panel).toBeVisible()
    await box.press('Escape')
    await expect(panel).toBeHidden()
    await expect(box).toHaveValue(' @')
    await remove.click()
    await expect(capsule).toBeHidden()

    // IME: while composing, the typed pinyin does not filter, Enter does not pick or send; on commit the panel follows.
    await box.fill('')
    await box.pressSequentially('@')
    await expect(options.first()).toBeVisible()
    const all = await options.count()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'zhe', selectionStart: 3, selectionEnd: 3 })
    await expect(box).toHaveValue('@zhe')
    await expect(options).toHaveCount(all)
    // An IME confirms with Enter as keydown key=Process / keyCode 229 while composing.
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
    await expect(page.getByTestId('mention-selected')).toBeHidden()
    await expect(box).toHaveValue('@zhe')
    await cdp.send('Input.insertText', { text: '折纸' })
    await expect(box).toHaveValue('@折纸')
    await expect(options).toHaveCount(1)
    await expect(options.first()).toHaveAttribute('data-mention-option', 'cad-dev')

    // IME composing plain Chinese with no @ never opens the panel.
    await box.fill('')
    await cdp.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 })
    await cdp.send('Input.insertText', { text: '你好' })
    await expect(box).toHaveValue('你好')
    await expect(panel).toBeHidden()
    await context.close()
  }
  console.log('t665-mention-layout: ok')
} finally {
  await browser.close()
}
