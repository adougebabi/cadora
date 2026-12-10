// PWA: manifest parses with icons, the service worker registers and serves the shell offline.
import { chromium } from '@playwright/test'
const [base] = process.argv.slice(2)
const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()
await page.goto(base + '/')
const manifest = await page.evaluate(async () => {
  const href = document.querySelector('link[rel=manifest]').href
  const m = await (await fetch(href)).json()
  return { name: m.name, icons: m.icons.length, display: m.display }
})
const sw = await page.evaluate(async () => {
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 8000))])
  return reg ? reg.active?.state ?? 'registered' : 'none'
})
await page.reload()
await ctx.setOffline(true)
let offline = 'failed'
try {
  await page.reload({ timeout: 8000 })
  offline = (await page.locator('#root').count()) ? 'shell served' : 'no shell'
} catch (e) { offline = 'failed: ' + e.message.split('\n')[0] }
await browser.close()
console.log(JSON.stringify({ manifest, sw, offline }))
