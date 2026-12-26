import { chromium } from '@playwright/test'
const [,, url, w, h, sel, js] = process.argv
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: +h }, hasTouch: +w <= 768 })
await p.goto(url); await p.waitForTimeout(2000); await p.locator(sel).first().click(); await p.waitForTimeout(1000)
console.log(JSON.stringify(await p.evaluate(js), null, 1)); await b.close()
