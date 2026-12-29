// cadora: T-709 C1 C2 C3
// Confirmed drafts say what actually happened: items that matched existing tasks are linked on the card and
// in PM's reply, and an older reply stored with the raw create_tasks JSON (I-235) reads as a plain summary.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { previewUrl } from './support/preview-url.mjs'

const base = previewUrl()
const existing = ['T-91048', 'T-91049', 'T-91050', 'T-91092']
const browser = await chromium.launch()
try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`${base}/?draft=outcome#/p/cadora/pm`)
    const card = page.locator('[data-decision-card="D-709a"]').first()
    await card.waitFor({ state: 'visible', timeout: 15000 })

    // C1: the card shows the four existing tasks as links, labelled as such.
    const existingRow = card.locator('[data-existing-tasks]')
    assert.match(await existingRow.innerText(), /已有任务（此前已建，本次未重复创建）/, `existing label at ${width}`)
    assert.deepEqual(await existingRow.locator('[data-task-ref]').allInnerTexts(), existing, `existing links at ${width}`)
    assert.doesNotMatch(await card.innerText(), /草案已执行|已自动创建/, `card claims new tasks at ${width}`)
    const reply = page.locator('[data-message-id="draft-all-existing-reply"]')
    assert.match(await reply.innerText(), /这 4 项已经建过，这次没有重复建/, `all-existing reply at ${width}`)
    for (const id of existing) assert.equal(await reply.getByText(id, { exact: true }).count(), 1, `${id} linked in reply at ${width}`)

    // C2: new and existing tasks are listed separately.
    const mixed = page.locator('[data-decision-card="D-709b"]').first()
    assert.match(await mixed.innerText(), /已自动创建 T-91107/, `mixed created at ${width}`)
    assert.deepEqual(await mixed.locator('[data-existing-tasks] [data-task-ref]').allInnerTexts(), ['T-91048', 'T-91049'], `mixed existing at ${width}`)

    // C3: the legacy reply reads as a summary; other details stay.
    const legacy = page.locator('[data-message-id="draft-legacy-reply"]')
    const legacyText = (await legacy.innerText()).replace(/\s+/g, '')
    assert.match(legacyText, /这4项已经建过，这次没有重复建：T-91048、T-91049、T-91050、T-91092/, `legacy summary at ${width}: ${legacyText}`)
    assert.match(await page.locator('[data-message-id="draft-other-detail"]').innerText(), /草案里的任务都被你删掉了/, `other detail kept at ${width}`)
    const log = await page.locator('[role="log"]').innerText()
    for (const leak of ['task_action', 'duplicate_ok', 'notCreated', '"created"', '{"']) {
      assert.ok(!log.includes(leak), `"${leak}" shown in the chat at ${width}`)
    }
    await page.close()
  }
  console.log('t709 draft outcome: ok')
} finally {
  await browser.close()
}
