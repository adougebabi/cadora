// T-69 inbox cards aligned with PM bot ChatCard: verifies C1-C4 and saves 375/768 screenshots.
// Build with VITE_DATA=mock, then run: node web/e2e/t69-inbox.mjs <screenshot-dir>
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const origin = 'http://cadora.test'
const out = process.argv[2]
if (out) await mkdir(out, { recursive: true })

async function extractCardMetrics(locator) {
  return locator.evaluate((card) => {
    const cs = getComputedStyle(card)
    const textWrap = card.children[0]
    const textCs = textWrap ? getComputedStyle(textWrap) : null
    const title = textWrap?.querySelector('p')
    const titleCs = title ? getComputedStyle(title) : null
    // Body is inside ChatCardBody wrapper div > div
    const bodyWrap = textWrap?.children[2]
    const body = bodyWrap?.firstElementChild
    const bodyCs = body ? getComputedStyle(body) : null
    const inset = card.children[1]
    const insetCs = inset ? getComputedStyle(inset) : null
    const actionsRow = inset?.lastElementChild
    const actionsCs = actionsRow ? getComputedStyle(actionsRow) : null
    const buttons = actionsRow ? Array.from(actionsRow.querySelectorAll('button')).map((b) => {
      const bcs = getComputedStyle(b)
      return {
        text: b.textContent?.trim(),
        height: bcs.height,
        borderRadius: bcs.borderRadius,
        fontSize: bcs.fontSize,
        paddingLeft: bcs.paddingLeft,
        paddingRight: bcs.paddingRight,
        bg: bcs.backgroundColor,
        color: bcs.color,
        borderColor: bcs.borderColor,
      }
    }) : []
    const pills = Array.from(card.querySelectorAll('span')).filter((s) => s.className.includes('rounded-sm') && s.className.includes('px-2')).map((p) => {
      const pcs = getComputedStyle(p)
      return {
        text: p.textContent?.trim(),
        height: pcs.height,
        borderRadius: pcs.borderRadius,
        fontSize: pcs.fontSize,
        fontWeight: pcs.fontWeight,
        paddingLeft: pcs.paddingLeft,
        paddingRight: pcs.paddingRight,
        bg: pcs.backgroundColor,
        color: pcs.color,
        borderWidth: pcs.borderTopWidth,
      }
    })
    return {
      frame: {
        borderRadius: cs.borderRadius,
        borderTopWidth: cs.borderTopWidth,
        borderTopColor: cs.borderTopColor,
        backgroundColor: cs.backgroundColor,
        containerType: cs.containerType,
      },
      textPadding: textCs ? {
        top: textCs.paddingTop,
        right: textCs.paddingRight,
        bottom: textCs.paddingBottom,
        left: textCs.paddingLeft,
        gap: textCs.rowGap,
      } : null,
      title: titleCs ? {
        fontSize: titleCs.fontSize,
        fontWeight: titleCs.fontWeight,
        lineHeight: titleCs.lineHeight,
      } : null,
      body: bodyCs ? {
        fontSize: bodyCs.fontSize,
        color: bodyCs.color,
        lineHeight: bodyCs.lineHeight,
      } : null,
      insetPadding: insetCs ? {
        left: insetCs.paddingLeft,
        right: insetCs.paddingRight,
        bottom: insetCs.paddingBottom,
      } : null,
      actions: actionsCs ? {
        display: actionsCs.display,
        justifyContent: actionsCs.justifyContent,
        flexWrap: actionsCs.flexWrap,
        gap: actionsCs.columnGap,
      } : null,
      buttons,
      pills,
    }
  })
}

const browser = await chromium.launch()

async function runWidth(width) {
  const mobile = width === 375
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  const page = await ctx.newPage()
  const failures = []
  page.on('pageerror', (e) => failures.push(e.message))
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith('/api/')) {
      failures.push(`unexpected api call: ${pathname}`)
      await route.abort()
      return
    }
    await route.fulfill({ path: join(dist, pathname === '/' ? 'index.html' : pathname.slice(1)) })
  })

  for (const theme of ['light', 'dark']) {
    await page.addInitScript((t) => localStorage.setItem('cadora.theme', t), theme)
    // 1. Measure PM bot ResultCard and DecisionCard warning pill
    await page.goto(`${origin}/#/p/cc/pm`)
    await page.locator('[role=log] article').first().waitFor()
    await page.evaluate((t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.waitForTimeout(200)

    const pmResult = await extractCardMetrics(page.locator('[role=log] article', { hasText: 'T-21 签到页头像已修好' }).first())
    const pmDecision = await extractCardMetrics(page.locator('[role=log] article', { hasText: 'T-16 照片生成队列已经打回' }).first())
    expect(pmResult, `PM ResultCard found (${theme}@${width})`).toBeTruthy()
    expect(pmDecision, `PM DecisionCard found (${theme}@${width})`).toBeTruthy()
    const pmWarningPill = pmDecision.pills.find((p) => p.text === '待决策')
    expect(pmWarningPill, `PM warning pill found (${theme}@${width})`).toBeTruthy()

    // 2. Open Public Inbox and compare styles (C1, C2, C3, C4)
    await page.goto(`${origin}/#/inbox`)
    await page.locator('ul article').first().waitFor()
    await page.evaluate((t) => {
      document.documentElement.classList.toggle('dark', t === 'dark')
    }, theme)
    await page.waitForTimeout(200)

    const inboxMerge = await extractCardMetrics(page.locator('ul article', { hasText: 'T-21 签到页头像不显示' }).first())
    expect(inboxMerge, `Inbox merge card found (${theme}@${width})`).toBeTruthy()

    // C1: Frame, radius, padding, title & description typography match PM ChatCard exactly
    expect(inboxMerge.frame).toEqual(pmResult.frame)
    expect(inboxMerge.textPadding).toEqual(pmResult.textPadding)
    expect(inboxMerge.title).toEqual(pmResult.title)
    expect(inboxMerge.body).toEqual(pmResult.body)

    // C2: Inset padding, action row layout, button styles (outline + primary) match PM ResultCard
    expect(inboxMerge.insetPadding).toEqual(pmResult.insetPadding)
    expect(inboxMerge.actions).toEqual(pmResult.actions)
    expect(inboxMerge.buttons.length).toBe(2)
    expect(pmResult.buttons.length).toBe(2)
    // Secondary (outline) on left, primary on right
    for (let i = 0; i < 2; i++) {
      expect(inboxMerge.buttons[i].height).toEqual(pmResult.buttons[i].height)
      expect(inboxMerge.buttons[i].borderRadius).toEqual(pmResult.buttons[i].borderRadius)
      expect(inboxMerge.buttons[i].fontSize).toEqual(pmResult.buttons[i].fontSize)
      expect(inboxMerge.buttons[i].bg).toEqual(pmResult.buttons[i].bg)
      expect(inboxMerge.buttons[i].color).toEqual(pmResult.buttons[i].color)
      expect(inboxMerge.buttons[i].borderColor).toEqual(pmResult.buttons[i].borderColor)
    }

    // C3: Pending count pill matches PM card warning status Pill
    const pendingPill = await page.evaluate(() => {
      const header = document.querySelector('header')
      const pill = header?.querySelector('span')
      if (!pill) return null
      const pcs = getComputedStyle(pill)
      return {
        text: pill.textContent?.trim(),
        height: pcs.height,
        borderRadius: pcs.borderRadius,
        fontSize: pcs.fontSize,
        fontWeight: pcs.fontWeight,
        paddingLeft: pcs.paddingLeft,
        paddingRight: pcs.paddingRight,
        bg: pcs.backgroundColor,
        color: pcs.color,
        borderWidth: pcs.borderTopWidth,
      }
    })
    expect(pendingPill, `Pending pill rendered in inbox header (${theme}@${width})`).toBeTruthy()
    expect(pendingPill.text).toMatch(/\d+\s*项待处理/)
    expect({ ...pendingPill, text: '' }).toEqual({ ...pmWarningPill, text: '' })

    // C4: No overflow, no clipped key info, >= 44px touch targets inside all inbox cards
    const layoutCheck = await page.evaluate(() => {
      const issues = []
      const vw = document.documentElement.clientWidth
      if (document.documentElement.scrollWidth > vw + 1) {
        issues.push(`page horizontal overflow: ${document.documentElement.scrollWidth} > ${vw}`)
      }
      for (const card of document.querySelectorAll('ul article')) {
        const r = card.getBoundingClientRect()
        if (r.left < -0.5 || r.right > vw + 0.5) {
          issues.push(`card outside viewport: left=${r.left} right=${r.right} vw=${vw}`)
        }
        if (card.scrollWidth > card.clientWidth + 1) {
          issues.push(`card horizontal overflow: ${card.textContent?.slice(0, 24)}`)
        }
        for (const el of card.querySelectorAll('button, a')) {
          const b = el.getBoundingClientRect()
          if (b.right > r.right + 0.5 || b.left < r.left - 0.5) {
            issues.push(`interactive element clips card: ${el.textContent?.trim()}`)
          }
          const after = getComputedStyle(el, '::after')
          const ah = after.content !== 'none' ? parseFloat(after.height) : 0
          if (Math.max(b.height, ah) < 43.5) {
            issues.push(`hit area ${Math.round(Math.max(b.height, ah))}px: ${el.textContent?.trim()}`)
          }
        }
      }
      return issues
    })
    expect(layoutCheck, `layout check (${theme}@${width})`).toEqual([])

    if (out) {
      const fullHeight = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewportSize({ width, height: Math.max(900, fullHeight) })
      await page.waitForTimeout(200)
      await page.screenshot({ path: join(out, `inbox-${theme}-${width}.png`) })
      await page.setViewportSize({ width, height: 900 })
    }
  }

  expect(failures, `no page errors at ${width}`).toEqual([])
  await ctx.close()
}

for (const w of [375, 768]) {
  await runWidth(w)
}
await browser.close()
console.log('T-69 inbox verification passed (375 & 768, light & dark)')
