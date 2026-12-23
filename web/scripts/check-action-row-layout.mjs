import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const VIEWPORTS = [375, 768, 1024, 1280, 1440]
const MAX_TEXT_LINE_RATIO = 1.6
const SAME_ROW_TOLERANCE_PX = 6
const WIDTH_TOLERANCE_PX = 1
const require = createRequire(import.meta.url)
const repo = fileURLToPath(new URL('../../', import.meta.url))

const CADORA_ROUTES = [
  { path: '/', ready: 'main header h1' },
  { path: '/#/inbox', ready: '.inbox-card' },
  { path: '/#/settings', ready: '[role="tabpanel"]' },
  { path: '/#/spaces', ready: '[aria-label="空间概况"]' },
  { path: '/#/p/cadora/group', ready: '[data-message-id]' },
  { path: '/#/p/cadora/pm', ready: '[data-message-id]' },
  { path: '/#/p/mist-tide/group?tab=board', ready: '.board-card-list' },
  { path: '/#/p/mist-tide/task/T-91021', ready: 'main header h1' },
  { path: '/#/p/mist-tide/task/T-91022', ready: 'main header h1' },
  { path: '/#/p/cadora/settings', ready: '[role="tabpanel"]' },
  { path: '/#/p/cadora/knowledge', ready: 'main' },
  { path: '/#/projects/new', ready: '#np-spaces' },
]

function resolveTarget() {
  const arg = process.argv[2]?.trim()
  const fromEnvironment = process.env.BASE_URL?.trim() || process.env.BASE_URL_PREVIEW?.trim()
  const raw = arg && /^https?:\/\//i.test(arg) ? arg : fromEnvironment
  if (!raw) {
    throw new Error('需要分支名或预览地址：分支引用（如 origin/dev、dev）需配合 BASE_URL；也可直接传入 http:// 或 https:// 预览地址。')
  }

  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`预览地址无效：${raw}。请提供完整的 http:// 或 https:// 地址。`)
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.host) {
    throw new Error(`预览地址无效：${raw}。请提供完整的 http:// 或 https:// 地址。`)
  }
  console.log(`Action row layout target: ${raw} (source: ${arg && /^https?:\/\//i.test(arg) ? 'argument URL' : process.env.BASE_URL?.trim() ? 'BASE_URL' : 'BASE_URL_PREVIEW'})`)
  return raw.replace(/\/$/, '')
}

async function preparePage(page, path) {
  if (path === '/#/inbox') {
    const notices = page.getByTestId('inbox-notices').getByRole('button', { name: /^其他通知/ })
    if (await notices.count() && await notices.getAttribute('aria-expanded') === 'false') {
      await notices.click().catch(() => {})
    }
  }
}

async function collectViolations(page, pageUrl, viewportWidth) {
  return page.evaluate(({ url, width, maxRatio, rowTol, widthTol }) => {
    const CARD_CLASS_RE = /(?:^|[-_])card$/i
    const NON_ACTION_BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, article, ul, ol, table, form, input, textarea'
    const BUTTON_SELECTOR = 'button, [role="button"]'

    function isVisible(el) {
      if (!el) return false
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false
      const style = getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden'
    }

    function isCardElement(el) {
      if (el.closest('[role="dialog"]')) return false
      if (el.matches('article, [role="article"], [data-pattern-card]')) return true
      return Array.from(el.classList).some(cls => CARD_CLASS_RE.test(cls))
    }

    function describeElement(el) {
      const tag = el.tagName.toLowerCase()
      const id = el.id ? `#${el.id}` : ''
      const attrs = ['data-pattern-action-row', 'data-pattern-card']
        .filter(name => el.hasAttribute(name))
        .map(name => `[${name}="${el.getAttribute(name)}"]`)
        .join('')
      const cls = Array.from(el.classList).slice(0, 3).map(c => `.${c}`).join('')
      return `${tag}${id}${attrs}${cls}`
    }

    function findActionRowsInCard(card) {
      const candidates = []
      const seen = new Set()

      const addCandidate = (el) => {
        if (seen.has(el) || !isVisible(el)) return
        seen.add(el)
        candidates.push(el)
      }

      for (const el of card.querySelectorAll('[data-pattern-action-row]')) {
        addCandidate(el)
      }
      for (const el of card.querySelectorAll('footer')) {
        if (el.querySelector('[data-pattern-action-row]')) continue
        if (el.querySelector(NON_ACTION_BLOCK_SELECTOR)) continue
        const hasProseWrapper = Array.from(el.children).some(
          child => !child.matches(BUTTON_SELECTOR) && !child.querySelector('[data-pattern-action-row]') && child.textContent.trim().length > 0 && !Array.from(child.children).every(gc => gc.matches(BUTTON_SELECTOR)),
        )
        if (hasProseWrapper) continue
        if (el.querySelector(BUTTON_SELECTOR)) addCandidate(el)
      }
      for (const el of card.querySelectorAll('[class*="action" i], [role="group"], [role="toolbar"]')) {
        if (el.matches(BUTTON_SELECTOR) || el.closest('[data-pattern-action-row], footer')) continue
        if (el.querySelector('[data-pattern-action-row]')) continue
        if (el.querySelector(NON_ACTION_BLOCK_SELECTOR)) continue
        if (el.querySelector(BUTTON_SELECTOR)) addCandidate(el)
      }

      // Keep innermost candidates if one candidate wraps another.
      return candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)))
    }

    function measureTextHeight(button) {
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
      let minTop = Infinity
      let maxBottom = -Infinity
      let hasText = false
      let node
      while ((node = walker.nextNode())) {
        if (!node.textContent || !node.textContent.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const rect = range.getBoundingClientRect()
        if (rect.height <= 0 && rect.width <= 0) continue
        hasText = true
        minTop = Math.min(minTop, rect.top)
        maxBottom = Math.max(maxBottom, rect.bottom)
      }
      return hasText ? maxBottom - minTop : 0
    }

    function getLineHeightPx(el) {
      const cs = getComputedStyle(el)
      const parsed = Number.parseFloat(cs.lineHeight)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
      const fontSize = Number.parseFloat(cs.fontSize) || 14
      return fontSize * 1.2
    }

    const cards = Array.from(document.querySelectorAll('article, [role="article"], [data-pattern-card], [class*="card" i]'))
      .filter(el => isVisible(el) && isCardElement(el))

    const checkedRows = new Set()
    const violations = []

    for (const card of cards) {
      const rows = findActionRowsInCard(card)
      for (const row of rows) {
        if (checkedRows.has(row)) continue
        checkedRows.add(row)

        const buttons = Array.from(row.querySelectorAll(BUTTON_SELECTOR))
          .filter(btn => isVisible(btn) && btn.getAttribute('aria-hidden') !== 'true')
        if (buttons.length === 0) continue

        const rowRect = row.getBoundingClientRect()
        const rowStyle = getComputedStyle(row)
        const flexGroup = row.querySelector('[data-pattern-action-group]') || row
        const flexWrap = getComputedStyle(flexGroup).flexWrap
        const isWrappingLayout = flexWrap === 'wrap' || flexWrap === 'wrap-reverse' || rowStyle.flexWrap === 'wrap' || rowStyle.flexWrap === 'wrap-reverse'

        const parentEl = row.parentElement
        let parentInnerWidth = rowRect.width
        if (parentEl) {
          const ps = getComputedStyle(parentEl)
          const pad = (Number.parseFloat(ps.paddingLeft) || 0) + (Number.parseFloat(ps.paddingRight) || 0)
          parentInnerWidth = Math.max(0, parentEl.getBoundingClientRect().width - pad)
        }
        const fillsParentWidth = rowRect.width > 0 && rowRect.width + widthTol >= parentInnerWidth

        const buttonRects = buttons.map(btn => btn.getBoundingClientRect())
        const totalButtonsWidth = buttonRects.reduce((sum, r) => sum + r.width, 0)
        const buttonLabels = buttons.map(b => b.textContent.trim() || b.getAttribute('aria-label') || '(icon)')
        const rowDesc = describeElement(row)

        const widthInsufficient = rowRect.width <= 0 || (rowRect.width + widthTol < totalButtonsWidth && !(isWrappingLayout && fillsParentWidth))
        if (widthInsufficient) {
          violations.push({
            type: 'width',
            viewport: width,
            page: url,
            element: rowDesc,
            buttons: buttonLabels,
            measured: `containerWidth=${rowRect.width.toFixed(1)}px, buttonsTotalWidth=${totalButtonsWidth.toFixed(1)}px`,
          })
        }

        for (let i = 0; i < buttons.length; i += 1) {
          const btn = buttons[i]
          const textHeight = measureTextHeight(btn)
          if (textHeight <= 0) continue
          const lineHeight = getLineHeightPx(btn)
          const ratio = textHeight / lineHeight
          if (ratio > maxRatio) {
            violations.push({
              type: 'wrap',
              viewport: width,
              page: url,
              element: `${rowDesc} > ${describeElement(btn)} ("${buttonLabels[i]}")`,
              buttons: buttonLabels,
              measured: `textHeight=${textHeight.toFixed(1)}px, lineHeight=${lineHeight.toFixed(1)}px, ratio=${ratio.toFixed(2)} (max ${maxRatio})`,
            })
          }
        }

        if (buttons.length > 1) {
          const centers = buttonRects.map(r => (r.top + r.bottom) / 2)
          const spread = Math.max(...centers) - Math.min(...centers)
          const expectedWrap = isWrappingLayout && fillsParentWidth && rowRect.width + widthTol < totalButtonsWidth
          if (spread > rowTol && !expectedWrap) {
            violations.push({
              type: 'multiline',
              viewport: width,
              page: url,
              element: rowDesc,
              buttons: buttonLabels,
              measured: `buttonCenterY=[${centers.map(c => c.toFixed(1)).join(', ')}], spread=${spread.toFixed(1)}px (max ${rowTol}px)`,
            })
          }
        }
      }
    }

    return violations
  }, {
    url: pageUrl,
    width: viewportWidth,
    maxRatio: MAX_TEXT_LINE_RATIO,
    rowTol: SAME_ROW_TOLERANCE_PX,
    widthTol: WIDTH_TOLERANCE_PX,
  })
}

async function resolveRoutes(page, target) {
  const parsed = new URL(target)
  const isRootUrl = (parsed.pathname === '/' || parsed.pathname === '') && !parsed.hash
  await page.goto(target, { waitUntil: 'domcontentloaded' })
  if (!isRootUrl) {
    return [{ url: target, path: parsed.pathname + parsed.hash, ready: 'body' }]
  }
  const isSpa = await page.locator('#root').count() > 0
  if (!isSpa) {
    return [{ url: target, path: '/', ready: 'body' }]
  }
  return CADORA_ROUTES.map(r => ({
    url: `${target}${r.path}`,
    path: r.path,
    ready: r.ready,
  }))
}

async function launchBrowser() {
  const launcherDir = await mkdtemp(join(tmpdir(), 'action-row-launcher-'))
  for (const dir of [process.env.INVESTIGATION_DIR, process.env.CADORA_EVIDENCE_DIR]) {
    if (dir && existsSync(join(dir, 'browser.cjs')) && existsSync(join(dir, 'browser.json'))) {
      return require(join(dir, 'browser.cjs'))()
    }
  }
  const own = join(repo, 'internal/space/browser.cjs')
  if (existsSync(join(repo, 'internal/space/browser.json'))) return require(own)()

  const playwright = dirname(require.resolve('playwright/package.json', {
    paths: [dirname(require.resolve('@playwright/test/package.json'))],
  }))
  const launcher = join(launcherDir, 'browser.cjs')
  await copyFile(own, launcher)
  await writeFile(join(launcherDir, 'browser.json'), JSON.stringify({ playwright }))
  return require(launcher)()
}

async function main() {
  const target = resolveTarget()
  const browser = await launchBrowser()
  const allViolations = []

  try {
    const probePage = await browser.newPage({ viewport: { width: VIEWPORTS[0], height: 900 } })
    let routes
    try {
      routes = await resolveRoutes(probePage, target)
    } finally {
      await probePage.close()
    }

    for (const width of VIEWPORTS) {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        hasTouch: width <= 768,
        serviceWorkers: 'block',
      })
      try {
        for (const route of routes) {
          await page.goto(route.url, { waitUntil: 'domcontentloaded' })
          await page.locator(route.ready).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
          await preparePage(page, route.path)
          const violations = await collectViolations(page, route.url, width)
          allViolations.push(...violations)
        }
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }

  if (allViolations.length > 0) {
    console.error(`Action row layout check failed (${allViolations.length} violation(s)):`)
    for (const v of allViolations) {
      console.error(
        `  [${v.viewport}px] [${v.type}] page=${v.page} element=${v.element} | ${v.measured} | buttons=${JSON.stringify(v.buttons)}`,
      )
    }
    process.exit(1)
  }

  console.log(`Action row layout check passed across viewports [${VIEWPORTS.join(', ')}].`)
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
