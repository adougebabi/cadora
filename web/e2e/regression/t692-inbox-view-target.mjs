// cadora: T-692 C1
// 收件箱「建议」「方案」提醒点「查看详情」：跳到生成提醒的那条消息所在的会话，并把那条消息放进可见区域。
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()

async function openFromInbox(page, url, cardText) {
  await page.goto(url)
  const entry = page.locator('.inbox-group article').filter({ hasText: cardText }).first()
  await entry.waitFor({ state: 'visible', timeout: 15000 })
  await entry.locator('.inbox-card-select').click()
  // The entry opens beside the list on a PC and as a full-screen dialog on a phone.
  await page.locator('.inbox-pane, .inbox-sheet').getByRole('button', { name: '查看详情' }).click()
}

async function assertLanded(page, { path, messageId, label }) {
  await page.waitForFunction(p => location.hash.startsWith(`#${p}`), path, { timeout: 15000 })
  const row = page.locator(`[data-message-id="${messageId}"]`)
  await row.waitFor({ state: 'visible', timeout: 15000 })
  // The page clears the focus hash once the message is in view; a page that never found it leaves it.
  await page.waitForFunction(p => location.hash === `#${p}`, path, { timeout: 15000 })
  await page.waitForTimeout(800) // let the smooth scroll settle before measuring
  const inView = await row.evaluate(el => {
    const r = el.getBoundingClientRect()
    return r.bottom > 0 && r.top < window.innerHeight && r.height > 0
  })
  assert.ok(inView, `${label}: message ${messageId} is in the viewport`)
  assert.equal(await page.locator('.inbox-page').count(), 0, `${label}: left the inbox`)
}

const browser = await chromium.launch()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    await openFromInbox(page, `${base}/?inbox=investigation-proposal#/inbox`, 'T-91015')
    await assertLanded(page, { path: '/p/mist-tide/pm', messageId: 'mist-proposal-card', label: `${width} 建议` })

    await openFromInbox(page, `${base}/#/inbox`, 'T-91099')
    await assertLanded(page, { path: '/p/cadora/pm', messageId: 'cad-draft', label: `${width} 方案` })
    await page.close()
  }
  console.log('ok t692-inbox-view-target')
} finally {
  await browser.close()
}
