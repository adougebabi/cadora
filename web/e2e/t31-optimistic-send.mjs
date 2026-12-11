// T-31 browser self-check: optimistic message sending, failure retry, server id swap, non-blocking composer.
// Usage: node e2e/t31-optimistic-send.mjs <baseURL> <outDir> <user> <password>
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const [base, out, user, password] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const problems = []
const fail = (m) => problems.push(m)

for (const [w, h, scheme] of [[375, 812, 'light'], [1280, 820, 'dark']]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => fail(`${w}: pageerror ${e.message}`))

  await page.goto(`${base}/`)
  await page.getByLabel('用户名').fill(user)
  await page.getByLabel('密码').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await page.getByText('companion-chat · 项目组').waitFor({ timeout: 5000 })
  await page.goto(`${base}/#/p/cc/pm`)
  await page.getByRole('textbox').waitFor()

  // Intercept POST /messages to hold first two sends and fail the third once before succeeding on retry.
  let postIndex = 0
  const gates = []
  await page.route('**/api/v1/conversations/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const idx = ++postIndex
    if (idx === 1 || idx === 2) {
      await new Promise((r) => gates.push(r))
      return route.continue()
    }
    if (idx === 3) {
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: '服务暂时不可用' } }),
      })
    }
    return route.continue()
  })

  const box = page.getByRole('textbox')
  const sendBtn = page.getByRole('button', { name: '发送' })
  const log = page.locator('[role=log]')

  // C1 + C4: send msg1 while held, verify immediate render & cleared input, then send msg2 while msg1 is still pending.
  const msg1 = `乐观第一条-${w}`
  const msg2 = `连续第二条-${w}`
  await box.fill(msg1)
  await sendBtn.click()
  if ((await box.inputValue()) !== '') fail(`${w}: C1 input not cleared immediately`)
  const item1 = log.locator('li', { hasText: msg1 })
  if ((await item1.count()) !== 1) fail(`${w}: C1 msg1 not inserted immediately`)
  const tempId1 = await item1.getAttribute('data-message-id')
  if (!tempId1?.startsWith('local-')) fail(`${w}: C1 expected temp id, got ${tempId1}`)

  if (await box.isDisabled()) fail(`${w}: C4 textarea disabled during send`)
  await box.fill(msg2)
  if (await sendBtn.isDisabled()) fail(`${w}: C4 send button disabled during in-flight request`)
  await sendBtn.click()
  if ((await box.inputValue()) !== '') fail(`${w}: C4 input not cleared on second send`)
  if ((await log.locator('li', { hasText: msg2 }).count()) !== 1) fail(`${w}: C4 msg2 not inserted immediately`)

  // C3: release both requests and verify server ids replace temp ids without duplicates.
  while (gates.length < 2) await page.waitForTimeout(20)
  gates.splice(0).forEach((release) => release())
  await page.waitForFunction(
    (text) => {
      const items = [...document.querySelectorAll('[role=log] li')].filter((el) => el.textContent?.includes(text))
      return items.length === 1 && !items[0].getAttribute('data-message-id')?.startsWith('local-')
    },
    msg1,
    { timeout: 5000 },
  )
  await page.waitForFunction(
    (text) => {
      const items = [...document.querySelectorAll('[role=log] li')].filter((el) => el.textContent?.includes(text))
      return items.length === 1 && !items[0].getAttribute('data-message-id')?.startsWith('local-')
    },
    msg2,
    { timeout: 5000 },
  )
  if ((await log.locator('li', { hasText: msg1 }).count()) !== 1) fail(`${w}: C3 duplicate msg1`)
  if ((await log.locator('li', { hasText: msg2 }).count()) !== 1) fail(`${w}: C3 duplicate msg2`)

  // C2: third send fails -> shows failed state + preserves text -> click retry -> succeeds with server id.
  const msg3 = `失败后重试-${w}`
  await box.fill(msg3)
  await sendBtn.click()
  const item3 = log.locator('li', { hasText: msg3 })
  await item3.locator('[role=alert]').waitFor({ timeout: 5000 })
  await page.screenshot({ path: `${out}/t31-${w}-${scheme}-failed.png` })
  if ((await item3.getAttribute('data-send-status')) !== 'failed') fail(`${w}: C2 missing failed status`)
  await item3.getByRole('button', { name: '重试' }).click()
  await page.waitForFunction(
    (text) => {
      const items = [...document.querySelectorAll('[role=log] li')].filter((el) => el.textContent?.includes(text))
      return items.length === 1 && !items[0].getAttribute('data-message-id')?.startsWith('local-') && !items[0].querySelector('[role=alert]')
    },
    msg3,
    { timeout: 5000 },
  )
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (overflow > 0) fail(`${w}: horizontal overflow ${overflow}px`)
  await ctx.close()
}

await browser.close()
console.log(problems.length ? problems.join('\n') : 'all checks passed')
process.exit(problems.length ? 1 : 0)
