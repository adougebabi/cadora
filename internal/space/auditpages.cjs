// Runs the DOM check (domaudit.cjs) on pages, for design runs: node auditpages.cjs <playwright dir> <pages.json> <out.json>.
// pages.json: [{name, url, width, parts?}]; out.json: [{name, width, audit, styles?}] (audit null when the page could not be
// checked). parts maps a part's name to a CSS selector; styles holds the computed style of its first visible match,
// for comparing the same part across pages (site audit).
const fs = require('node:fs')
const audit = require('./domaudit.cjs')
const props = ['height', 'paddingTop', 'paddingLeft', 'borderTopWidth', 'borderBottomWidth', 'borderBottomColor', 'borderLeftWidth', 'borderRadius', 'backgroundColor', 'boxShadow']
const stylesOf = (page, parts) => page.evaluate(([parts, props]) => {
  const out = {}
  for (const [name, sel] of Object.entries(parts)) {
    const el = [...document.querySelectorAll(sel)].find((e) => e.checkVisibility())
    if (!el) { out[name] = null; continue }
    const cs = getComputedStyle(el)
    out[name] = Object.fromEntries(props.map((p) => [p, p === 'height' ? Math.round(el.getBoundingClientRect().height) + 'px' : cs[p]]))
  }
  return out
}, [parts, props]).catch(() => null)
const [, , pw, input, output] = process.argv
;(async () => {
  const { chromium } = require(pw)
  const browser = await chromium.launch()
  const out = []
  for (const p of JSON.parse(fs.readFileSync(input, 'utf8'))) {
    const page = await browser.newPage({ viewport: { width: p.width, height: p.width > 600 ? 900 : 812 } })
    let result = null
    let styles = null
    try {
      await page.goto(p.url, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(500)
      result = await audit(page)
      if (p.parts) styles = await stylesOf(page, p.parts)
    } catch (err) {
      result = null
    }
    out.push({ name: p.name, width: p.width, audit: result, styles })
    await page.close().catch(() => {})
  }
  await browser.close()
  fs.writeFileSync(output, JSON.stringify(out))
})().catch((err) => { console.error(String(err && err.message || err)); process.exit(1) })
