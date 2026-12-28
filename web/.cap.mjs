import { chromium } from '@playwright/test'
import fs from 'node:fs'
// node .cap.mjs spec.json outDir [w h]
// spec: [{n, url, steps:[sel|{fill:[sel,text]}|{wait:ms}|{js:code}]}]
const [,, spec, outDir, w = '390', h = '844'] = process.argv
const list = JSON.parse(fs.readFileSync(spec, 'utf8'))
const b = await chromium.launch()
for (const s of list) {
  const p = await b.newPage({ viewport: { width: +w, height: +h }, hasTouch: +w <= 768 })
  try {
    await p.goto('http://localhost:4941/#' + s.url); await p.waitForTimeout(1800)
    for (const st of s.steps ?? []) {
      if (typeof st === 'string') await p.locator(st).first().click({ timeout: 4000 })
      else if (st.fill) await p.locator(st.fill[0]).first().fill(st.fill[1])
      else if (st.js) await p.evaluate(st.js)
      else if (st.hover) await p.locator(st.hover).first().hover()
      await p.waitForTimeout(st.wait ?? 700)
    }
  } catch (e) { console.log(s.n, 'ERR', e.message.split('\n')[0]) }
  await p.screenshot({ path: `${outDir}/${s.n}.png` }); await p.close()
}
await b.close()
