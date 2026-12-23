// cadora: T-733 C1
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const baseURL = process.argv[2]
assert.ok(baseURL, 'Usage: node web/e2e/regression/t733-chip-underline.mjs <baseURL>')
const browser = await chromium.launch()
const widths = [375, 390, 768, 1280, 1440]

try {
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 769, serviceWorkers: 'block' })
    try {
      await page.goto(`${baseURL}/#/projects/new`)
      const spaces = page.locator('[aria-labelledby="np-spaces"] [data-pattern-label="chip"]')
      const merge = page.locator('[aria-labelledby="np-merge"] [data-ui-chip]')
      const targets = [['space selection', spaces], ['merge mode', merge]]
      for (const [name, locator] of targets) {
        await locator.first().waitFor({ state: 'visible', timeout: 15000 }).catch(async () => {
          const heading = name === 'space selection' ? '#np-spaces' : '#np-merge'
          throw new Error(`No rendered ${name} chip found at ${width}px; section heading count: ${await page.locator(heading).count()}`)
        })
        const count = await locator.count()
        assert.ok(count > 0, `No rendered ${name} chip found at ${width}px`)
        for (let i = 0; i < count; i++) {
          const chip = locator.nth(i)
          const result = await chip.evaluate(el => {
            const text = el.matches('[data-ui-chip]') ? el.querySelector('[data-ui-chip-capsule]') : el
            const style = getComputedStyle(text)
            const range = document.createRange()
            range.selectNodeContents(text)
            const rect = range.getBoundingClientRect()
            const suspicious = [...text.querySelectorAll('*')].some(node => {
              const s = getComputedStyle(node)
              const r = node.getBoundingClientRect()
              return s.borderBottomStyle !== 'none' && parseFloat(s.borderBottomWidth) > 0 &&
                Math.abs(r.bottom - rect.bottom) <= 3
            })
            return { text: text.textContent.trim(), decoration: style.textDecorationLine, suspicious, html: el.outerHTML }
          })
          if (result.decoration.includes('underline') || result.suspicious) {
            console.error(JSON.stringify({ width, ...result }, null, 2))
            assert.fail(`Chip underline found at ${width}px: ${result.text}`)
          }
        }
      }
      const inbox = await page.context().newPage()
      await inbox.setViewportSize({ width, height: 900 })
      await inbox.goto(`${baseURL}/#/inbox`)
      await inbox.locator('[data-ui-chip]').first().waitFor()
      const inboxChips = inbox.locator('[data-ui-chip]')
      assert.ok(await inboxChips.count() > 0, 'Inbox should render real shared chips')
      const badInbox = await inboxChips.evaluateAll(els => els.map(el => {
        const node = el.querySelector('[data-ui-chip-capsule]')
        return { html: el.outerHTML, text: node.textContent.trim(), decoration: getComputedStyle(node).textDecorationLine }
      }).filter(x => x.decoration.includes('underline')))
      if (badInbox.length) console.error(JSON.stringify({ width, badInbox }, null, 2))
      assert.deepEqual(badInbox, [], `Inbox chip underline at ${width}px`)
      await inbox.close()
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
