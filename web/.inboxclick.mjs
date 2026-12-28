import { chromium } from '@playwright/test'
const b = await chromium.launch()
for (const [w,h] of [[390,844],[1440,960],[1100,800]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w <= 768 })
  await p.goto('http://localhost:4941/#/inbox'); await p.waitForTimeout(2000)
  const cards = p.locator('.inbox-card[data-mode=list]')
  const n = await cards.count(); const out = []
  for (let i = 0; i < Math.min(n, 3); i++) {
    const box = await cards.nth(i).boundingBox()
    if (w <= 768) await p.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 12)
    else await p.mouse.click(box.x + box.width / 2, box.y + box.height - 12)
    await p.waitForTimeout(500)
    const sheet = await p.locator('.inbox-sheet').count()
    const pane = await p.locator('.inbox-pane h2').first().textContent().catch(() => '')
    out.push({ i, sheet, pane })
    if (sheet) { await p.getByRole('button', { name: '返回收件箱' }).click(); await p.waitForTimeout(300) }
  }
  console.log(w, JSON.stringify(out))
  await p.close()
}
await b.close()
