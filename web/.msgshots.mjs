import { chromium } from '@playwright/test'
const [,, url, dir, w = '1440'] = process.argv
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: +w, height: 6000 } })
await p.goto(url); await p.waitForTimeout(2500)
const rows = p.locator('[role=log] > li, [role=log] > *')
const n = await rows.count(); const out = []
for (let i = 0; i < n; i++) {
  const r = rows.nth(i); const box = await r.boundingBox(); if (!box || box.height < 30) continue
  const kind = await r.evaluate(el => el.querySelector('[data-message-id]')?.getAttribute('data-message-kind') ?? el.getAttribute('data-message-kind') ?? '')
  await r.screenshot({ path: `${dir}/msg-${String(i).padStart(2, '0')}.png` }); out.push(`${i}:${kind}:${Math.round(box.height)}`)
}
console.log(out.join(' ')); await b.close()
