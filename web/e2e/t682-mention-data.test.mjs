// T-682: @mention data layer, outbox intent preservation, and mock behavior.
// Run from web/: node --test e2e/t682-mention-data.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { QueryClient } from '@tanstack/react-query'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '../src/store/outbox.ts'

const msg = (id, text, extra = {}) => ({ id, conversationId: 'group:cadora', author: 'user', kind: 'text', at: Date.now(), text, ...extra })

async function loadAppModules() {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const queries = await server.ssrLoadModule('/src/lib/queries.ts')
    const mockApiMod = await server.ssrLoadModule('/src/mock/api.ts')
    const mockDataMod = await server.ssrLoadModule('/src/mock/data.ts')
    return { queries, mockApi: mockApiMod.api, seedMessages: mockDataMod.messages, close: () => server.close() }
  } catch (err) {
    await server.close()
    throw err
  }
}

test('C3: outbox preserves intent and to on send failure and retry', async () => {
  useOutbox.setState({ byConv: {} })
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'group:cc'], [])
  const calls = []
  let fail = true
  const transport = {
    send: async (...args) => {
      calls.push(args)
      if (fail) throw new Error('offline')
      return msg('m2', '@折纸 Bot 收到', { conversationId: 'group:cc', to: 'cad-dev', intent: 'mention' })
    },
  }
  const { localId, done } = sendOptimistic(qc, { conversationId: 'group:cc', text: '@折纸 Bot 收到', to: 'cad-dev', intent: 'mention' }, transport)
  const pending = mergeMessages([], useOutbox.getState().byConv['group:cc'])
  assert.equal(pending[0].intent, 'mention')
  assert.equal(pending[0].to, 'cad-dev')

  await done
  assert.deepEqual(calls[0], ['group:cc', '@折纸 Bot 收到', 'cad-dev', undefined, undefined, 'mention'])
  assert.equal(useOutbox.getState().byConv['group:cc'][0].status, 'failed')
  assert.equal(useOutbox.getState().byConv['group:cc'][0].intent, 'mention')

  fail = false
  await retryOptimistic(qc, 'group:cc', localId, transport)
  assert.deepEqual(calls[1], ['group:cc', '@折纸 Bot 收到', 'cad-dev', undefined, undefined, 'mention'])
  assert.equal((useOutbox.getState().byConv['group:cc'] ?? EMPTY_OUTBOX).length, 0)
})

test('C1 & C2: queries topic keys, mock mentionCandidates, and mock @mention receipts', async () => {
  const { queries, mockApi, seedMessages, close } = await loadAppModules()
  try {
    // C1: mentionCandidates refreshes on bots and messages events
    assert.ok(queries.keysForTopics(['bots'])?.includes('mentionCandidates'))
    assert.ok(queries.keysForTopics(['messages'])?.includes('mentionCandidates'))
    assert.equal(typeof queries.useMentionCandidates, 'function')

    // C2: candidates list PM first, includes idle on-duty bot, excludes unavailable bots
    const candidates = await mockApi.mentionCandidates('cadora')
    assert.ok(candidates.length > 0)
    assert.equal(candidates[0].isPM, true)
    assert.equal(candidates[0].botId, 'cad-pm')
    assert.ok(candidates.some(c => !c.isPM && !c.busy), 'includes at least one idle on-duty bot')
    assert.ok(!candidates.some(c => c.botId === 'cad-offline'), 'excludes offline-space bot')
    assert.ok(!candidates.some(c => c.botId === 'cad-qa-2' || c.botId === 'cad-design-2'), 'excludes disabled bots')

    // C2: @ other bot pushes single read receipt quoting original message, no old CC event
    const before = (await mockApi.messages('group:cadora')).length
    const sent = await mockApi.send('group:cadora', '看看这个', 'cad-dev', undefined, undefined, 'mention')
    assert.equal(sent.intent, 'mention')
    assert.equal(sent.to, 'cad-dev')

    await new Promise(r => setTimeout(r, 400))
    const after = await mockApi.messages('group:cadora')
    const added = after.slice(before)
    assert.equal(added.length, 2, 'only user message + single ack receipt')
    assert.ok(!added.some(m => m.text?.includes('已作为补充说明发给')), 'no old CC event')
    assert.equal(added[1].author, 'bot:cad-dev')
    assert.equal(added[1].ackOf, sent.id)
    assert.equal(added[1].replyToMessageId, sent.id)
    assert.match(added[1].text, /收到，我看到了/)

    // C2: quoting a plan card uses the plan-reply receipt template
    const beforePlan = after.length
    const planSent = await mockApi.send('group:cadora', '同意方案', 'cad-plan', undefined, 'cad-plan-ready', 'mention')
    await new Promise(r => setTimeout(r, 400))
    const afterPlan = (await mockApi.messages('group:cadora')).slice(beforePlan)
    assert.equal(afterPlan.length, 2)
    assert.equal(afterPlan[1].ackOf, planSent.id)
    assert.equal(afterPlan[1].taskId, 'T-60')
    assert.equal(afterPlan[1].planVersion, 2)
    assert.match(afterPlan[1].text, /已记为 T-60 方案 v2 的回复/)

    // C2: unavailable bot pushes PM unavailability notice
    const beforeOffline = (await mockApi.messages('group:cadora')).length
    const offlineSent = await mockApi.send('group:cadora', '在吗', 'cad-offline', undefined, undefined, 'mention')
    await new Promise(r => setTimeout(r, 400))
    const afterOffline = (await mockApi.messages('group:cadora')).slice(beforeOffline)
    assert.equal(afterOffline.length, 2)
    assert.equal(afterOffline[1].author, 'pm')
    assert.equal(afterOffline[1].kind, 'event')
    assert.equal(afterOffline[1].ackOf, offlineSent.id)
    assert.equal(afterOffline[1].unavailable, true)
    assert.match(afterOffline[1].text, /现在不可用/)

    // Seeded sample receipt in group:cadora
    const sampleAck = seedMessages.find(m => m.id === 'cad-mention-ack')
    assert.ok(sampleAck && sampleAck.kind === 'text')
    assert.equal(sampleAck.conversationId, 'group:cadora')
    assert.equal(sampleAck.ackOf, 'cad-mention-sample')
    assert.equal(sampleAck.replyToMessageId, 'cad-mention-sample')
  } finally {
    await close()
  }
})
