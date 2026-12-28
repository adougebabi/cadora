import { chromium } from '@playwright/test'
import { pathToFileURL } from 'node:url'
const [,, dir, ...ids] = process.argv
const b = await chromium.launch()
for (const id of ids) {
  const p = await b.newPage({ viewport: { width: id === '03' ? 1752 : 390, height: id === '03' ? 1020 : 844 } })
  await p.goto(pathToFileURL(`${dir}/p${id}.html`).href); await p.waitForTimeout(300)
  await p.screenshot({ path: `${dir}/p${id}.png` }); await p.close()
}
await b.close()
