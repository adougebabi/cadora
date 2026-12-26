import { chromium } from '@playwright/test'
const [,, url, out, w, h, ...steps] = process.argv
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: +h }, hasTouch: +w <= 768 })
await p.goto(url); await p.waitForTimeout(2000)
for (const s of steps) { await p.locator(s).first().click({ force: true }); await p.waitForTimeout(700) }
await p.screenshot({ path: out }); await b.close()
