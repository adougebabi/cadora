import { chromium } from '@playwright/test'
import { pathToFileURL } from 'node:url'
// node .sheet.mjs out.png cols cellW file...
const [,, out, cols, cellW, ...files] = process.argv
const html = `<body style="margin:0;background:#888;display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:6px;font:12px sans-serif">${files.map(f => `<figure style="margin:0;background:#fff"><figcaption style="padding:2px">${f.split('/').pop()}</figcaption><img src="${pathToFileURL(f)}" style="width:100%;display:block"></figure>`).join('')}</body>`
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: cols * (+cellW + 6), height: 400 } })
const fs = await import('node:fs'); const tmp = out + '.html'; fs.writeFileSync(tmp, html); await p.goto(pathToFileURL(tmp).href); await p.waitForTimeout(300)
await p.screenshot({ path: out, fullPage: true }); await b.close()
