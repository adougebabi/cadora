// cadora: T-847 C1
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { previewBase } from '../preview-base.mjs'

const require = createRequire(import.meta.url)
const evidence = process.env.CADORA_EVIDENCE_DIR
const launch = require(join(evidence, 'browser.cjs'))
const { base, close } = await previewBase(process.argv[2] ?? process.env.BASE_URL_PREVIEW)
const screenshotPhase = process.env.T847_SCREENSHOT_PHASE
const pages = [
  { name: 'group', path: '/p/cadora/group', ready: '[data-message-id]', reference: true },
  { name: 'pm', path: '/p/cadora/pm', ready: '[data-message-id]' },
  { name: 'inbox', path: '/inbox', ready: '.inbox-card-select', longList: true },
  { name: 'project-settings', path: '/p/cadora/settings', ready: '[role="tabpanel"]' },
  { name: 'spaces', path: '/spaces', ready: '[aria-label="空间概况"]' },
]
const differences = []
const timeout = 30_000
let browser
try {
  browser = await launch()
  for (const width of [375, 768, 1280]) {
    let reference
    for (const target of pages) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: width <= 768,
        reducedMotion: 'reduce',
        colorScheme: 'light',
        serviceWorkers: 'block',
      })
      page.setDefaultTimeout(timeout)
      await page.goto(base + '/#' + target.path, { waitUntil: 'domcontentloaded' })
      const main = page.getByRole('main')
      const header = main.locator('[data-page-top-bar]').filter({ has: page.locator('h1') }).first()
      try {
        await header.waitFor()
        await main.locator(target.ready).first().waitFor({ state: 'attached' })
      } catch (error) {
        const content = (await page.locator('body').innerText()).slice(0, 350)
        throw new Error(`${width}px ${target.path}: expected a page header and ${target.ready} within ${timeout}ms. Visible content: ${content}`, { cause: error })
      }
      const skin = await header.evaluate(el => {
        const style = getComputedStyle(el)
        return Object.fromEntries(['backgroundColor', 'borderBottomColor', 'borderBottomWidth', 'height', 'paddingLeft', 'paddingRight']
          .map(property => [property, style[property]]))
      })
      if (screenshotPhase) {
        await page.screenshot({ path: join(evidence, `t847-${screenshotPhase}-${width}-${target.name}.png`) })
      }
      if (target.reference) {
        reference = skin
        await page.close()
        continue
      }
      const label = `${width}px ${target.path}`
      for (const [property, expected] of Object.entries(reference)) {
        if (skin[property] !== expected) differences.push(`${label} ${property}: ${skin[property]}, expected ${expected}`)
      }

      if (target.longList) {
        await page.getByRole('tab', { name: /^全部/ }).click()
        await page.getByRole('tab', { name: /^全部/ }).and(page.locator('[aria-selected=true]')).waitFor()
      }
      const layout = await main.evaluate(el => {
        const doc = document.scrollingElement
        const nested = [...el.querySelectorAll('*')].filter(node => {
          const style = getComputedStyle(node)
          return node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1 &&
            /^(auto|scroll)$/.test(style.overflowY) && !node.closest('[role=dialog], pre, textarea')
        })
        el.scrollTop = el.scrollHeight
        return {
          horizontalOverflow: Math.max(doc.scrollWidth - doc.clientWidth, el.scrollWidth - el.clientWidth),
          documentScroll: doc.scrollHeight - doc.clientHeight,
          nested: nested.map(node => node.id || node.classList[0] || node.tagName),
          mainScroll: el.scrollTop,
        }
      })
      if (layout.horizontalOverflow > 0) differences.push(`${label}: horizontal overflow ${layout.horizontalOverflow}px`)
      if (layout.documentScroll > 1) differences.push(`${label}: document scrolls ${layout.documentScroll}px`)
      if (layout.nested.length) differences.push(`${label}: nested vertical scrollers ${layout.nested.join(', ')}`)
      if ((target.longList || target.name === 'pm') && layout.mainScroll <= 0) {
        differences.push(`${label}: long content must scroll in main`)
      }
      await page.close()
    }
  }
  assert.ok(differences.length === 0, differences.join('\n'))
  console.log('T-847 C1: headers, horizontal fit and page scrolling verified at 375px, 768px and 1280px')
} finally {
  await browser?.close()
  close()
}
