// cadora: T-733 C1
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const baseURL = process.argv[2]
assert.ok(baseURL, 'Usage: node web/e2e/regression/t733-chip-underline.mjs <baseURL>')
const browser = await chromium.launch()
const widths = [375, 390, 768, 1280, 1440]

try {
  for (const width of widths) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      hasTouch: width < 769,
      serviceWorkers: 'block',
    })
    try {
      const page = await context.newPage()
      await page.goto(`${baseURL}/#/projects/new`)
      await page.locator('#np-spaces').waitFor({ state: 'visible' })
      await page.locator('#np-merge').waitFor({ state: 'visible' })

      const sections = [
        {
          name: '在哪些空间上干活',
          selector: '[aria-labelledby="np-spaces"] [data-pattern-label="chip"]',
          textSelector: null,
        },
        {
          name: '合并方式',
          selector: '[aria-labelledby="np-merge"] [data-ui-chip]',
          textSelector: '[data-ui-chip-capsule]',
        },
      ]

      for (const section of sections) {
        const chips = page.locator(section.selector)
        await chips.first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
          throw new Error(`T-733 C1: ${section.name}区块在 ${width}px 没有命中真实渲染的胶囊`)
        })
        const count = await chips.count()
        assert.ok(count > 0, `T-733 C1: ${section.name}区块在 ${width}px 没有命中胶囊`)

        for (let index = 0; index < count; index++) {
          const chip = chips.nth(index)
          const result = await chip.evaluate((element, textSelector) => {
            const textRoot = textSelector ? element.querySelector(textSelector) : element
            if (!textRoot) return { missingTextRoot: true, html: element.outerHTML }

            const textNodes = []
            const walker = document.createTreeWalker(textRoot, NodeFilter.SHOW_TEXT)
            while (walker.nextNode()) {
              if (walker.currentNode.textContent?.trim()) textNodes.push(walker.currentNode)
            }
            const textElements = [...new Set(textNodes.map(node => node.parentElement).filter(Boolean))]
            return {
              text: textRoot.textContent.trim(),
              html: element.outerHTML,
              textElements: textElements.map(node => {
                const style = getComputedStyle(node)
                const rect = node.getBoundingClientRect()
                return {
                  tag: node.tagName,
                  text: node.textContent.trim(),
                  decoration: style.textDecorationLine,
                  borderBottomStyle: style.borderBottomStyle,
                  borderBottomWidth: style.borderBottomWidth,
                  borderBottomAtText: node !== element && node !== textRoot && style.borderBottomStyle !== 'none' &&
                    parseFloat(style.borderBottomWidth) > 0 && rect.height > 0,
                }
              }),
            }
          }, section.textSelector)

          const bad = result.missingTextRoot || !result.textElements?.length ||
            result.textElements.some(text => text.decoration.split(/\s+/).includes('underline') || text.borderBottomAtText)
          if (bad) {
            console.error(JSON.stringify({ width, section: section.name, index, ...result }, null, 2))
            assert.fail(`T-733 C1: ${section.name}区块胶囊文字存在下划线或贴字下边框（${width}px）`)
          }
        }
      }
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
