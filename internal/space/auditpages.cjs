// Runs the DOM check (domaudit.cjs) on pages, for design runs: node auditpages.cjs <playwright dir> <pages.json> <out.json>.
// pages.json: [{name, url, width}]; out.json: [{name, width, audit}] (audit null when the page could not be checked).
const fs = require('node:fs')
const audit = require('./domaudit.cjs')
const [, , pw, input, output] = process.argv
;(async () => {
  const { chromium } = require(pw)
  const browser = await chromium.launch()
  const out = []
  for (const p of JSON.parse(fs.readFileSync(input, 'utf8'))) {
    const page = await browser.newPage({ viewport: { width: p.width, height: p.width > 600 ? 900 : 812 } })
    let result = null
    try {
      await page.goto(p.url, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(500)
      result = await audit(page)
    } catch (err) {
      result = null
    }
    out.push({ name: p.name, width: p.width, audit: result })
    await page.close().catch(() => {})
  }
  await browser.close()
  fs.writeFileSync(output, JSON.stringify(out))
})().catch((err) => { console.error(String(err && err.message || err)); process.exit(1) })
