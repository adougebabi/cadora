// VITE_DATA=mock pnpm build, then node e2e/t83-composer.mjs ../artifacts/T-83
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const outDir = process.argv[2]
if (outDir) await mkdir(outDir, { recursive: true })

async function installHoldSend(page) {
  await page.addInitScript(() => {
    const origSetTimeout = window.setTimeout.bind(window)
    window.__sendTimers = []
    window.__holdSend = false
    window.setTimeout = (fn, ms, ...args) => {
      if (window.__holdSend && ms === 120) {
        const id = origSetTimeout(() => {}, 1_000_000)
        window.__sendTimers.push(() => {
          window.clearTimeout(id)
          fn(...args)
        })
        return id
      }
      return origSetTimeout(fn, ms, ...args)
    }
  })
}

async function setupRoute(page) {
  await page.route('http://cadora.test/**', (route) => {
    const p = new URL(route.request().url()).pathname
    return route.fulfill({ path: join(dist, p === '/' ? 'index.html' : p) })
  })
}

const browser = await chromium.launch()
try {
  // Verify on both 375 (mobile) and 768 (tablet/medium) in light & dark themes,
  // testing both Group chat and PM chat.
  const matrix = [
    { width: 375, height: 812, theme: 'light', route: '/#/p/cc/group', name: 'group' },
    { width: 375, height: 812, theme: 'dark', route: '/#/p/cc/group', name: 'group' },
    { width: 768, height: 900, theme: 'light', route: '/#/p/cc/group', name: 'group' },
    { width: 768, height: 900, theme: 'dark', route: '/#/p/cc/group', name: 'group' },
    { width: 768, height: 900, theme: 'light', route: '/#/p/cc/pm', name: 'pm' },
  ]

  for (const { width, height, theme, route, name } of matrix) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 640,
      serviceWorkers: 'block',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    await installHoldSend(page)
    await setupRoute(page)

    await page.goto(`http://cadora.test${route}`)
    const frame = page.getByTestId('composer-frame')
    await expect(frame).toBeVisible()
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
    await page.evaluate(() => document.fonts.ready)

    const textarea = frame.locator('textarea')
    const sendBtn = frame.locator('button[type="submit"]')
    const log = page.locator('[role="log"]')
    await expect(log).toBeVisible()

    const initialHeight = (await textarea.boundingBox()).height
    const initialBtnBox = await sendBtn.boundingBox()

    // --- C1: Empty state -> faded disabled + unified Tooltip 「先输入内容」 ---
    await expect(textarea).toHaveValue('')
    await expect(sendBtn).toBeDisabled()
    await expect(sendBtn).toHaveAttribute('aria-label', '发送')
    expect(await sendBtn.getAttribute('title')).toBeNull()

    const emptyOpacity = await sendBtn.evaluate((el) => parseFloat(getComputedStyle(el).opacity))
    expect(emptyOpacity, `${name}@${width}/${theme} empty send button should be faded`).toBeLessThan(0.6)

    const countBeforeEmptyEnter = await log.locator('> li').count()
    await textarea.focus()
    await textarea.press('Enter')
    await expect(textarea).toHaveValue('')
    expect(await log.locator('> li').count()).toBe(countBeforeEmptyEnter)

    // Whitespace-only input must stay disabled
    await textarea.fill('   \n  ')
    await expect(sendBtn).toBeDisabled()
    await textarea.fill('')

    // Hovering disabled send button shows unified Tooltip 「先输入内容」
    await sendBtn.hover()
    const tooltip = page.locator('[data-slot="tooltip-content"]')
    await expect(tooltip).toBeVisible({ timeout: 2000 })
    await expect(tooltip).toHaveText('先输入内容')
    await expect.poll(() => tooltip.evaluate((el) => parseFloat(getComputedStyle(el).opacity))).toBe(1)

    if (outDir && name === 'group') {
      await page.screenshot({ path: join(outDir, `empty-${width}-${theme}.png`) })
    }

    // Escape closes tooltip; keyboard Tab focus (:focus-visible) opens it immediately
    await page.keyboard.press('Escape')
    await expect(tooltip).toHaveCount(0)
    await page.mouse.move(10, 10)
    await textarea.focus()
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab')
      if (await sendBtn.evaluate((el) => document.activeElement === el)) break
    }
    await expect(sendBtn).toBeFocused()
    await expect(tooltip).toBeVisible({ timeout: 1000 })
    await expect(tooltip).toHaveText('先输入内容')
    await page.keyboard.press('Escape')
    await expect(tooltip).toHaveCount(0)

    // --- C2: Has content -> solid primary & enabled, no empty tooltip ---
    const sampleText = '请帮我核对登录页的错误提示文案'
    await textarea.fill(sampleText)
    await expect(sendBtn).toBeEnabled()
    await expect
      .poll(() => sendBtn.evaluate((el) => parseFloat(getComputedStyle(el).opacity)), {
        message: `${name}@${width}/${theme} active send button should be solid`,
      })
      .toBe(1)

    await sendBtn.hover()
    await page.waitForTimeout(450)
    await expect(tooltip).toHaveCount(0)
    await page.mouse.move(10, 10)
    await expect
      .poll(() => sendBtn.evaluate((el) => parseFloat(getComputedStyle(el).opacity)))
      .toBe(1)

    if (outDir && name === 'group') {
      await page.screenshot({ path: join(outDir, `ready-${width}-${theme}.png`) })
    }

    // --- C5: Chinese IME composition Enter must NOT send ---
    const countBeforeIme = await log.locator('> li').count()
    await textarea.focus()

    // Case 5a: compositionstart -> keydown(Enter) -> compositionend
    await textarea.evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'nihao' }))
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' }))
    })
    expect(await log.locator('> li').count(), `${name}@${width} C5a compositionstart guard`).toBe(countBeforeIme)
    await expect(textarea).toHaveValue(sampleText)

    // Case 5b: nativeEvent.isComposing === true
    await textarea.evaluate((el) => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true, cancelable: true }))
    })
    expect(await log.locator('> li').count(), `${name}@${width} C5b isComposing guard`).toBe(countBeforeIme)
    await expect(textarea).toHaveValue(sampleText)

    // Case 5c: keyCode === 229 (Safari IME fallback)
    await textarea.evaluate((el) => {
      const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'keyCode', { value: 229 })
      el.dispatchEvent(ev)
    })
    expect(await log.locator('> li').count(), `${name}@${width} C5c keyCode 229 guard`).toBe(countBeforeIme)
    await expect(textarea).toHaveValue(sampleText)

    // Shift+Enter inserts newline without sending
    await textarea.press('Shift+Enter')
    await textarea.type('第二行补充说明')
    expect(await log.locator('> li').count(), `${name}@${width} Shift+Enter should not send`).toBe(countBeforeIme)
    expect(await textarea.inputValue()).toContain('\n')

    // --- C3 + C4: Enter sends, clears without residue, shows loading state & prevents duplicate Enter ---
    await page.evaluate(() => {
      window.__holdSend = true
    })

    await textarea.press('Enter')

    // C3: textarea cleared immediately with no residual newline & height reset
    await expect(textarea).toHaveValue('')
    const resetHeight = (await textarea.boundingBox()).height
    expect(Math.abs(resetHeight - initialHeight), `${name}@${width} textarea height resets after send`).toBeLessThanOrEqual(2)

    // C4: send button shows loading state (aria-busy, spinner, disabled, fixed size)
    await expect(sendBtn).toBeDisabled()
    await expect(sendBtn).toHaveAttribute('aria-busy', 'true')
    await expect(sendBtn).toHaveAttribute('aria-label', '发送中')
    await expect(sendBtn.locator('svg.animate-spin')).toBeVisible()

    const sendingBtnBox = await sendBtn.boundingBox()
    expect(Math.abs(sendingBtnBox.width - initialBtnBox.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(sendingBtnBox.height - initialBtnBox.height)).toBeLessThanOrEqual(1)

    // No "先输入内容" tooltip while sending
    await expect(tooltip).toHaveCount(0)

    if (outDir && name === 'group') {
      await page.screenshot({ path: join(outDir, `sending-${width}-${theme}.png`) })
    }

    // C4: repeated Enter while sending must NOT send duplicates (neither empty nor with new text)
    await textarea.press('Enter')
    await textarea.press('Enter')
    await expect(textarea).toHaveValue('')
    expect(await page.evaluate(() => window.__sendTimers.length), `${name}@${width} repeated empty Enter`).toBe(1)

    await textarea.fill('发送中再次回车')
    await textarea.press('Enter')
    await expect(sendBtn).toBeDisabled()
    await expect(sendBtn).toHaveAttribute('aria-busy', 'true')
    expect(await page.evaluate(() => window.__sendTimers.length), `${name}@${width} Enter with text while sending blocked`).toBe(1)
    expect(await log.locator('li', { hasText: '发送中再次回车' }).count()).toBe(0)

    // Clear temp text and release the in-flight send
    await textarea.fill('')
    await page.evaluate(() => {
      window.__holdSend = false
      const timers = window.__sendTimers.splice(0)
      timers.forEach((fn) => fn())
    })

    // After send completes: loading state clears, button returns to empty disabled, message appears once
    await expect(sendBtn).not.toHaveAttribute('aria-busy', 'true', { timeout: 3000 })
    await expect(sendBtn).toHaveAttribute('aria-label', '发送')
    await expect(sendBtn).toBeDisabled()
    expect(await log.locator('li', { hasText: sampleText }).count()).toBe(1)

    // Page horizontal overflow check
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    )
    expect(overflow, `${name}@${width}/${theme} horizontal overflow`).toBe(false)
    expect(errors, `${name}@${width}/${theme} pageerror`).toEqual([])

    console.log(`${name}@${width}/${theme} OK`)
    await page.close()
  }
} finally {
  await browser.close()
}
