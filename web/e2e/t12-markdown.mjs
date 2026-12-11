// T-12 self-check: Markdown in chat bubbles. Usage: node e2e/t12-markdown.mjs <baseURL> <outDir>   (mock build)
// Sends a message mixing headings, lists, bold, inline code, a long code block, a wide table and a raw <script>,
// then checks rendering, overflow, that no script was inserted, links open in a new tab, and that a streaming
// reply keeps its earlier blocks in place while new text arrives.
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })

const sample = [
  '# Markdown 自检',
  '## 步骤',
  '1. 安装依赖：`pnpm install`',
  '2. **构建**并预览',
  '   - 子项：先跑 `pnpm build`',
  '- 看 [部署文档](https://example.com/docs/deploy)',
  '',
  '```bash',
  'VITE_DATA=mock pnpm --dir web build && pnpm --dir web preview --port 4917 --host 0.0.0.0 --strictPort && node e2e/screens.mjs http://localhost:4917 /tmp/shots',
  '```',
  '',
  '| 列一 | 列二 | 列三 | 列四 | 列五 | 列六 | 列七 | 列八 |',
  '|---|---|---|---|---|---|---|---|',
  '| 第一行 | 很长很长的单元格内容 | 3 | 4 | 5 | 6 | 7 | 8 |',
  '| 第二行 | b | c | d | e | f | g | h |',
  '',
  '<script>window.__xss = 1</script> <b>不该加粗</b> <img src=x onerror="window.__xss=2">',
].join('\n')

const browser = await chromium.launch()
const problems = []
const fail = (m) => problems.push(m)

for (const [w, h, scheme] of [[375, 812, 'light'], [1280, 820, 'dark']]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail(`${w}: ${e.message}`))
  await page.goto(`${base}/#/p/cc/group`)
  await page.waitForTimeout(1200)

  // Send the sample straight to a bot: the user bubble renders it, the bot streams a Markdown reply.
  await page.getByRole('button', { name: '@ 某个 bot' }).click()
  await page.getByRole('list', { name: '选择要 @ 的 bot' }).getByRole('button').first().click()
  await page.getByRole('textbox').fill(sample)
  await page.getByRole('button', { name: '发送' }).click()
  await page.waitForTimeout(900)

  const log = page.locator('[role=log]')
  const userBubble = log.locator('li').filter({ hasText: 'Markdown 自检' }).last()
  await userBubble.scrollIntoViewIfNeeded()

  // C1
  if ((await userBubble.locator('h3', { hasText: 'Markdown 自检' }).count()) !== 1) fail(`${w}: heading not rendered`)
  if ((await userBubble.locator('ol li').count()) < 2) fail(`${w}: ordered list not rendered`)
  if ((await userBubble.locator('strong', { hasText: '构建' }).count()) !== 1) fail(`${w}: bold not rendered`)
  if ((await userBubble.locator('code', { hasText: 'pnpm install' }).count()) !== 1) fail(`${w}: inline code not rendered`)
  const raw = await userBubble.innerText()
  if (/^#|\*\*|```/m.test(raw)) fail(`${w}: raw Markdown symbols visible`)
  // C2
  const pre = userBubble.locator('pre')
  const preBox = await pre.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, ff: getComputedStyle(el).fontFamily, ox: getComputedStyle(el).overflowX }))
  if (!(preBox.sw > preBox.cw && preBox.ox === 'auto')) fail(`${w}: code block not scrollable ${JSON.stringify(preBox)}`)
  if (!/mono/i.test(preBox.ff)) fail(`${w}: code block not monospace: ${preBox.ff}`)
  const bubbleFits = await userBubble.evaluate((li) => li.scrollWidth <= li.clientWidth)
  if (!bubbleFits) fail(`${w}: bubble overflows its row`)
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (pageOverflow > 0) fail(`${w}: page overflows horizontally by ${pageOverflow}px`)
  // C3
  if (await page.evaluate(() => window.__xss)) fail(`${w}: script executed`)
  if ((await log.locator('script, img[src=x], li b').count()) > 0) fail(`${w}: raw HTML inserted into DOM`)
  if (!raw.includes('<script>window.__xss = 1</script>')) fail(`${w}: raw HTML not shown as text`)
  // C5
  const a = userBubble.locator('a', { hasText: '部署文档' })
  if ((await a.getAttribute('target')) !== '_blank' || !/noopener/.test((await a.getAttribute('rel')) ?? '')) fail(`${w}: link attrs wrong`)
  await page.screenshot({ path: `${out}/t12-${w}-${scheme}-sample.png` })
  await userBubble.screenshot({ path: `${out}/t12-${w}-${scheme}-bubble.png` })

  // C4: while the bot reply streams, the first block node is reused (no remount) and its top doesn't move.
  const reply = log.locator('li').filter({ hasText: '收到，按你说的调整' }).last()
  await reply.waitFor({ timeout: 6000 })
  const first = reply.locator('p').first()
  await first.evaluate((el) => (el.dataset.mark = '1'))
  const top0 = await first.evaluate((el) => el.getBoundingClientRect().top - el.closest('li').getBoundingClientRect().top)
  await page.waitForTimeout(700)
  await page.screenshot({ path: `${out}/t12-${w}-${scheme}-streaming.png` })
  await page.waitForTimeout(3500)
  const after = await reply.locator('p').first().evaluate((el) => ({ mark: el.dataset.mark, top: el.getBoundingClientRect().top - el.closest('li').getBoundingClientRect().top }))
  if (after.mark !== '1') fail(`${w}: first block remounted during streaming`)
  if (Math.abs(after.top - top0) > 0.5) fail(`${w}: first block moved during streaming`)
  if ((await reply.locator('pre').count()) !== 1) fail(`${w}: streamed code block missing`)
  await page.screenshot({ path: `${out}/t12-${w}-${scheme}-streamed.png` })

  // Seeded bot report: wide table scrolls inside the bubble.
  const report = log.locator('li').filter({ hasText: '改好了' }).first()
  await report.scrollIntoViewIfNeeded()
  await report.screenshot({ path: `${out}/t12-${w}-${scheme}-report.png` })
  await ctx.close()
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'all checks passed')
process.exit(problems.length ? 1 : 0)
