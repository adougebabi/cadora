// T-444: quoted replies go through the optimistic outbox with their quote intact.
// Run from web/: node --test e2e/t444-quote-outbox.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryClient } from '@tanstack/react-query'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '../src/store/outbox.ts'

const visible = (qc, conv) => mergeMessages(qc.getQueryData(['messages', conv]) ?? [], useOutbox.getState().byConv[conv] ?? EMPTY_OUTBOX)
const msg = (id, text, extra = {}) => ({ id, conversationId: 'group:cc', author: 'user', kind: 'text', at: Date.now(), text, ...extra })

test('a quoted reply keeps replyToMessageId while sending, on the server call, after a failure and on retry', async () => {
  useOutbox.setState({ byConv: {} })
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'group:cc'], [msg('m1', '原消息')])
  const calls = []
  let fail = true
  const transport = {
    send: async (...args) => {
      calls.push(args)
      if (fail) throw new Error('offline')
      return msg('m2', '收到', { replyToMessageId: 'm1' })
    },
  }
  const { localId, done } = sendOptimistic(qc, { conversationId: 'group:cc', text: '收到', replyToMessageId: 'm1' }, transport)
  assert.equal(visible(qc, 'group:cc')[1].replyToMessageId, 'm1')
  await done
  assert.deepEqual(calls[0], ['group:cc', '收到', undefined, undefined, 'm1'])
  assert.equal(visible(qc, 'group:cc')[1].localStatus, 'failed')
  assert.equal(visible(qc, 'group:cc')[1].replyToMessageId, 'm1')

  fail = false
  await retryOptimistic(qc, 'group:cc', localId, transport)
  assert.deepEqual(calls[1], ['group:cc', '收到', undefined, undefined, 'm1'])
  const after = visible(qc, 'group:cc')
  assert.equal(after.length, 2)
  assert.equal(after[1].id, 'm2')
  assert.equal(after[1].replyToMessageId, 'm1')
})

test('a reply without a quote does not pass replyToMessageId, and a same-text server message with another quote is not claimed', async () => {
  useOutbox.setState({ byConv: {} })
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'group:cc'], [])
  const calls = []
  const { done } = sendOptimistic(qc, { conversationId: 'group:cc', text: '好' }, { send: async (...a) => { calls.push(a); return msg('m3', '好') } })
  await done
  assert.deepEqual(calls[0], ['group:cc', '好', undefined])
  const outbox = [{ id: 'local-x', conversationId: 'group:cc', text: '好', replyToMessageId: 'm9', at: 0, status: 'sending', baseServerIds: new Set() }]
  const merged = mergeMessages([msg('m4', '好')], outbox)
  assert.equal(merged.length, 2)
})
