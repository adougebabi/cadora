// T-31 automated unit & integration tests for optimistic message sending (C1-C4).
// Run from web/: node --test e2e/t31-outbox.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryClient } from '@tanstack/react-query'
import { EMPTY_OUTBOX, mergeMessages, retryOptimistic, sendOptimistic, useOutbox } from '../src/store/outbox.ts'

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function visible(qc, convId) {
  const server = qc.getQueryData(['messages', convId]) ?? []
  const outbox = useOutbox.getState().byConv[convId] ?? EMPTY_OUTBOX
  return mergeMessages(server, outbox)
}

function resetOutbox() {
  useOutbox.setState({ byConv: {} })
}

const serverMsg = (id, text, convId = 'pm:cc', to) => ({
  id,
  conversationId: convId,
  author: 'user',
  kind: 'text',
  at: Date.now(),
  text,
  ...(to ? { to } : {}),
})

test('C1 & C3: optimistic message appears immediately at list end and is replaced by server id with no duplicates', async () => {
  resetOutbox()
  const qc = new QueryClient()
  const convId = 'pm:cc'
  qc.setQueryData(['messages', convId], [serverMsg('m1', '你好')])

  const req = deferred()
  const { localId, done } = sendOptimistic(qc, { conversationId: convId, text: '马上发一条' }, { send: () => req.promise })

  // C1: visible immediately before API resolves
  const during = visible(qc, convId)
  assert.equal(during.length, 2)
  assert.equal(during[1].id, localId)
  assert.equal(during[1].text, '马上发一条')
  assert.equal(during[1].localStatus, 'sending')

  // C3: server response replaces temp message with server id, no duplicate
  req.resolve(serverMsg('m2', '马上发一条'))
  await done

  const after = visible(qc, convId)
  assert.equal(after.length, 2)
  assert.equal(after[1].id, 'm2')
  assert.equal(after[1].text, '马上发一条')
  assert.equal(after[1].localStatus, undefined)
  assert.equal(useOutbox.getState().byConv[convId], undefined)
})

test('C3 race: SSE refetch returning server message before POST resolves causes zero duplicates', async () => {
  resetOutbox()
  const qc = new QueryClient()
  const convId = 'pm:cc'
  qc.setQueryData(['messages', convId], [serverMsg('m1', '旧消息')])

  const req = deferred()
  const { done } = sendOptimistic(qc, { conversationId: convId, text: '竞态测试' }, { send: () => req.promise })

  // Simulate SSE refetch updating cache BEFORE POST resolves
  qc.setQueryData(['messages', convId], [serverMsg('m1', '旧消息'), serverMsg('m2', '竞态测试')])
  const mid = visible(qc, convId)
  assert.equal(mid.length, 2)
  assert.equal(mid[1].id, 'm2')
  assert.equal(mid[1].localStatus, undefined)

  // Now POST finishes with the same server message
  req.resolve(serverMsg('m2', '竞态测试'))
  await done

  const after = visible(qc, convId)
  assert.equal(after.length, 2)
  assert.deepEqual(
    after.map((m) => m.id),
    ['m1', 'm2'],
  )
})

test('C3 history: sending text identical to an older server message still shows both', async () => {
  resetOutbox()
  const qc = new QueryClient()
  const convId = 'pm:cc'
  qc.setQueryData(['messages', convId], [serverMsg('m1', '收到')])

  const req = deferred()
  const { localId, done } = sendOptimistic(qc, { conversationId: convId, text: '收到' }, { send: () => req.promise })

  const during = visible(qc, convId)
  assert.equal(during.length, 2)
  assert.equal(during[0].id, 'm1')
  assert.equal(during[1].id, localId)

  req.resolve(serverMsg('m2', '收到'))
  await done

  const after = visible(qc, convId)
  assert.deepEqual(
    after.map((m) => m.id),
    ['m1', 'm2'],
  )
})

test('C2: failed send preserves original text, survives refetches, and retries in place cleanly', async () => {
  resetOutbox()
  const qc = new QueryClient()
  const convId = 'group:cc'
  qc.setQueryData(['messages', convId], [serverMsg('g1', '开始', convId)])

  let calls = 0
  const { localId, done } = sendOptimistic(
    qc,
    { conversationId: convId, text: '需要保留的原文', to: 'cc-dev-1' },
    {
      send: async () => {
        calls++
        throw new Error('network down')
      },
      formatError: () => '服务暂时不可用，请稍后重试',
    },
  )
  await done

  // Failed state preserves text, @to, and reason
  const failed = visible(qc, convId)
  assert.equal(failed.length, 2)
  assert.equal(failed[1].id, localId)
  assert.equal(failed[1].text, '需要保留的原文')
  assert.equal(failed[1].to, 'cc-dev-1')
  assert.equal(failed[1].localStatus, 'failed')
  assert.equal(failed[1].localError, '服务暂时不可用，请稍后重试')

  // Survives an unrelated SSE refetch
  qc.setQueryData(['messages', convId], [serverMsg('g1', '开始', convId), serverMsg('g2', '别人发的新消息', convId)])
  const afterRefetch = visible(qc, convId)
  assert.equal(afterRefetch.length, 3)
  assert.equal(afterRefetch[2].id, localId)
  assert.equal(afterRefetch[2].localStatus, 'failed')

  // Retry succeeds and replaces temp id with server id; double-click during retry is a no-op
  const retryReq = deferred()
  const transport = {
    send: (_c, text, to) => {
      calls++
      assert.equal(text, '需要保留的原文')
      assert.equal(to, 'cc-dev-1')
      return retryReq.promise
    },
  }
  const retryPromise = retryOptimistic(qc, convId, localId, transport)
  assert.ok(retryPromise)
  // Duplicate click while sending must be ignored
  assert.equal(retryOptimistic(qc, convId, localId, transport), undefined)
  assert.equal(calls, 2)

  const retrying = visible(qc, convId)
  assert.equal(retrying.length, 3)
  assert.equal(retrying[2].localStatus, 'sending')

  retryReq.resolve(serverMsg('g3', '需要保留的原文', convId, 'cc-dev-1'))
  await retryPromise

  const confirmed = visible(qc, convId)
  assert.deepEqual(
    confirmed.map((m) => m.id),
    ['g1', 'g2', 'g3'],
  )
  assert.equal(confirmed[2].localStatus, undefined)
})

test('C4: multiple concurrent sends (including identical text) resolve cleanly without blocking or duplicating', async () => {
  resetOutbox()
  const qc = new QueryClient()
  const convId = 'pm:cc'
  qc.setQueryData(['messages', convId], [])

  const req1 = deferred()
  const req2 = deferred()
  const s1 = sendOptimistic(qc, { conversationId: convId, text: '连发' }, { send: () => req1.promise })
  const s2 = sendOptimistic(qc, { conversationId: convId, text: '连发' }, { send: () => req2.promise })

  // Both appear immediately while both requests are still pending
  const bothPending = visible(qc, convId)
  assert.deepEqual(
    bothPending.map((m) => m.id),
    [s1.localId, s2.localId],
  )

  // SSE delivers first message before either POST resolves -> 1 server + 1 sending = 2 total
  qc.setQueryData(['messages', convId], [serverMsg('m10', '连发')])
  const oneViaSse = visible(qc, convId)
  assert.equal(oneViaSse.length, 2)
  assert.deepEqual(
    oneViaSse.map((m) => m.id),
    ['m10', s2.localId],
  )

  // Both POSTs resolve
  req1.resolve(serverMsg('m10', '连发'))
  req2.resolve(serverMsg('m11', '连发'))
  await Promise.all([s1.done, s2.done])

  const final = visible(qc, convId)
  assert.deepEqual(
    final.map((m) => m.id),
    ['m10', 'm11'],
  )
})

test('C2 + C4: retrying a failed message after an identical message succeeded does not falsely dedupe', async () => {
  resetOutbox()
  const qc = new QueryClient()
  const convId = 'pm:cc'
  qc.setQueryData(['messages', convId], [])

  // First "ok" fails
  const first = sendOptimistic(qc, { conversationId: convId, text: 'ok' }, { send: async () => { throw new Error('boom') } })
  await first.done

  // Second "ok" succeeds
  const second = sendOptimistic(qc, { conversationId: convId, text: 'ok' }, { send: async () => serverMsg('m20', 'ok') })
  await second.done

  // Retry first "ok" -> baseServerIds refreshes to include m20, so it remains visible while sending
  const retryReq = deferred()
  const retryDone = retryOptimistic(qc, convId, first.localId, { send: () => retryReq.promise })
  const duringRetry = visible(qc, convId)
  assert.deepEqual(
    duringRetry.map((m) => m.id),
    ['m20', first.localId],
  )

  retryReq.resolve(serverMsg('m21', 'ok'))
  await retryDone

  const final = visible(qc, convId)
  assert.deepEqual(
    final.map((m) => m.id),
    ['m20', 'm21'],
  )
})
