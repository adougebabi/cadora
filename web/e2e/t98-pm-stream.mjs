// T-98 self-check: PM reply with live steps, streamed text and task chips (ui-spec C-22).
// Usage: node e2e/t98-pm-stream.mjs <baseURL> <outDir>   (VITE_DATA=mock build + preview, or VITE_DATA=mock pnpm dev)
// Sends PM a request, then checks: the steps show as an open list while PM works (C1) and are ticked as they
// finish (C2); the reply grows as a prefix of itself and no paragraph appears twice (C3); task ids are chips that
// open the task (C4) and show state and bot on hover (C5); at 375 nothing overflows the bubble (C6); and the view
// follows the stream at the bottom but stays put once the reader scrolls up.
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const problems = []
const fail = (m) => problems.push(m)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

for (const [w, h, scheme] of [[375, 812, 'light'], [375, 812, 'dark'], [1440, 900, 'light'], [1440, 900, 'dark']]) {
  const tag = `${w}-${scheme}`
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: false })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail(`${tag}: ${e.message}`))
  await page.goto(`${base}/#/p/cc/pm`)
  await page.locator('[role=log]').waitFor()
  await page.waitForTimeout(1200)

  await page.getByRole('textbox').fill('签到页的头像在手机上不显示')
  await page.getByRole('button', { name: '发送' }).click()

  // C1: a card with an open list of steps, not a single changing line.
  const steps = page.locator('[data-testid=thinking-steps]').last()
  await steps.waitFor({ state: 'attached', timeout: 5000 })
  const toggle = page.locator('[data-testid=thinking-toggle]').last()
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') fail(`${tag}: steps not expanded while PM works`)
  const n = await steps.locator('li').count()
  if (n < 3) fail(`${tag}: only ${n} steps listed`)
  const toggleBox = await toggle.boundingBox()
  if (!toggleBox || toggleBox.height < 44) fail(`${tag}: steps toggle shorter than 44px`)

  // C2: wait until at least two steps are ticked while the turn is still running.
  let ticked = false
  for (let i = 0; i < 60 && !ticked; i++) {
    const s = await steps.evaluate((ol) => ({
      done: ol.querySelectorAll('li[data-state=done]').length,
      active: ol.querySelectorAll('li[data-state=active]').length,
      checks: [...ol.querySelectorAll('li[data-state=done]')].every((li) => li.querySelector('svg.lucide-check')),
    }))
    if (s.done >= 2 && s.active === 1) {
      ticked = true
      if (!s.checks) fail(`${tag}: done step without a tick`)
    } else await sleep(100)
  }
  if (!ticked) fail(`${tag}: steps never showed two ticked with one active`)
  await page.screenshot({ path: `${out}/t98-${tag}-steps.png` })

  // C3: streamed text only grows, each sample is a prefix of the next.
  const bubble = page.locator('[data-streaming]').last()
  await bubble.waitFor({ timeout: 8000 })
  const samples = []
  let shot = false
  let followChecked = false
  for (let i = 0; i < 200; i++) {
    const s = await page.evaluate(() => {
      const el = [...document.querySelectorAll('[role=log] > li')].at(-1)
      const sc = document.scrollingElement
      return { text: el?.innerText ?? '', streaming: !!el?.querySelector('[data-streaming]'), gap: sc.scrollHeight - sc.scrollTop - sc.clientHeight }
    })
    samples.push(s.text)
    if (s.streaming && !followChecked && s.text.length > 40) {
      followChecked = true
      if (s.gap > 24) fail(`${tag}: not following the stream (${s.gap}px from bottom)`)
    }
    if (s.streaming && !shot && s.text.length > 80) {
      shot = true
      await page.screenshot({ path: `${out}/t98-${tag}-streaming.png` })
    }
    if (!s.streaming) break
    await sleep(60)
  }
  const norm = (t) => t.replace(/\s+/g, '')
  for (let i = 1; i < samples.length; i++) {
    if (!norm(samples[i]).startsWith(norm(samples[i - 1]).slice(0, -2))) {
      fail(`${tag}: streamed text was not a growing prefix at sample ${i}`)
      break
    }
  }
  const final = await page.locator('[role=log] > li').last().innerText()
  for (const p of ['顺手看了下相关的任务', '接下来', '交开工合约']) {
    const count = final.split(p).length - 1
    if (count !== 1) fail(`${tag}: "${p}" appears ${count} times`)
  }
  if ((await page.locator('[data-streaming]').count()) !== 0) fail(`${tag}: reply still marked streaming`)
  await page.waitForTimeout(300)
  if ((await toggle.getAttribute('aria-expanded')) !== 'false') fail(`${tag}: steps did not fold after PM finished`)
  if ((await page.locator('[data-testid=thinking-steps]').last().locator('li[data-state=done]').count()) !== n) fail(`${tag}: not every step ticked at the end`)

  // C4 / C5: chips in the reply.
  const reply = page.locator('[role=log] > li').last()
  const chips = reply.locator('[data-task-chip]')
  const chipCount = await chips.count()
  if (chipCount < 2) fail(`${tag}: ${chipCount} task chips in reply`)
  const related = chips.nth(1)
  const relatedId = await related.getAttribute('data-task-chip')
  await related.hover()
  const tip = page.locator('[role=tooltip]').last()
  await tip.waitFor({ timeout: 3000 }).catch(() => fail(`${tag}: no tooltip on hover`))
  const tipText = (await tip.innerText().catch(() => '')) || ''
  if (!/执行 |还没指派/.test(tipText)) fail(`${tag}: tooltip lacks bot: ${tipText}`)
  const state = tipText.split(' · ')[0].trim()
  if (!state || state === '状态未知') fail(`${tag}: tooltip lacks state: ${tipText}`)
  await page.screenshot({ path: `${out}/t98-${tag}-chip-hover.png` })

  // C6: the reply and step card fit their row at this width; no page-level horizontal scroll.
  const fit = await page.evaluate(() => {
    const li = [...document.querySelectorAll('[role=log] > li')]
    const bad = li.slice(-3).filter((el) => el.scrollWidth > el.clientWidth + 1).length
    const chips = [...document.querySelectorAll('[data-task-chip]')]
    const chipOut = chips.filter((c) => {
      const b = c.getBoundingClientRect()
      const bub = c.closest('[data-slot=message-bubble]')?.getBoundingClientRect()
      return bub && (b.left < bub.left - 0.5 || b.right > bub.right + 0.5)
    }).length
    return { bad, chipOut, page: document.documentElement.scrollWidth - document.documentElement.clientWidth }
  })
  if (fit.bad) fail(`${tag}: ${fit.bad} rows overflow`)
  if (fit.chipOut) fail(`${tag}: ${fit.chipOut} chips stick out of their bubble`)
  if (fit.page > 0) fail(`${tag}: page overflows by ${fit.page}px`)

  // Expand the finished steps again and shoot the settled reply.
  await page.mouse.move(0, 0)
  await toggle.click()
  await page.waitForTimeout(350)
  await page.locator('[data-testid=thinking-toggle]').last().scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${out}/t98-${tag}-done.png` })

  // C4: tapping a chip opens that task.
  await related.click()
  await page.waitForURL(new RegExp(`/task/${relatedId}`), { timeout: 3000 }).catch(() => fail(`${tag}: chip did not open ${relatedId}`))

  // Scroll follow: a second request; scroll up while the reply streams and stay there.
  if (scheme === 'light') {
    await page.goto(`${base}/#/p/cc/pm`)
    await page.locator('[role=log]').waitFor()
    await page.waitForTimeout(1200)
    await page.getByRole('textbox').fill('设置页保存后要提示一下')
    await page.getByRole('button', { name: '发送' }).click()
    await page.locator('[data-streaming]').last().waitFor({ timeout: 10000 })
    await page.waitForTimeout(300)
    await page.mouse.move(w / 2, h / 3)
    await page.mouse.wheel(0, -600)
    await page.waitForTimeout(250)
    const y0 = await page.evaluate(() => document.scrollingElement.scrollTop)
    await page.waitForTimeout(1500)
    const y1 = await page.evaluate(() => document.scrollingElement.scrollTop)
    if (Math.abs(y1 - y0) > 2) fail(`${tag}: view moved from ${y0} to ${y1} after scrolling up`)
    if (!(await page.getByRole('button', { name: /回到底部|条新消息/ }).isVisible())) fail(`${tag}: no back-to-bottom button after scrolling up`)
    await page.screenshot({ path: `${out}/t98-${tag}-scrolled-up.png` })
    await page.locator('[data-streaming]').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
  }
  await ctx.close()
}
await browser.close()
console.log(problems.length ? problems.join('\n') : 'all checks passed')
process.exit(problems.length ? 1 : 0)
