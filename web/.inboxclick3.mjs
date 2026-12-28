import { chromium } from '@playwright/test'
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1100, height: 800 } })
await p.goto('http://localhost:4941/#/inbox'); await p.waitForTimeout(2000)
p.on('console', m => console.log('console', m.text()))
await p.evaluate(() => { for (const t of ['pointerdown','mousedown','mouseup','click']) document.addEventListener(t, e => console.log(t, e.target.className?.toString().slice(0,40)), true) })
const box = await p.locator('.inbox-card[data-mode=list]').first().boundingBox()
for (const [x, y, label] of [[box.x + 80, box.y + 50, 'title'], [box.x + box.width / 2, box.y + box.height - 12, 'bottom']]) {
  await p.mouse.click(x, y); await p.waitForTimeout(600)
  console.log(label, 'sheet', await p.locator('.inbox-sheet').count())
  if (await p.locator('.inbox-sheet').count()) { await p.keyboard.press('Escape'); await p.getByRole('button', { name: '返回收件箱' }).click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(300) }
}
await b.close()
