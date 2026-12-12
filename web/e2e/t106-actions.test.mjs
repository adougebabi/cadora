// node --test e2e/t106-actions.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryClient } from '@tanstack/react-query'
import { withActionEcho, assignmentLine } from '../src/store/action-echo.ts'
import { mergeMessages, useOutbox } from '../src/store/outbox.ts'

const qc = new QueryClient()
const conversationId = 'group:demo'
const taskId = 'T-39'
const retry = { projectId: 'demo', taskId, line: '任务重试吧' }
const existing = { conversationId, taskId, author: 'user', kind: 'event', text: 'T-39 任务重试吧', id: 'old', at: 10 }
const visible = history => mergeMessages(history, useOutbox.getState().byConv[conversationId])
test.beforeEach(() => {
  useOutbox.setState({ byConv: {} })
  qc.setQueryData(['messages', conversationId], [existing])
})

test('C3, C4: an earlier retry stays visible, a new SSE event replaces exactly one in-flight retry', async () => {
  let calls = 0
  const run = async () => { calls++ }
  const first = withActionEcho(qc, retry, run)
  assert.equal(withActionEcho(qc, retry, run), first)
  assert.equal(visible([existing]).length, 2)
  const history = [existing, { ...existing, id: 'new', at: Date.now() }]
  assert.deepEqual(visible(history), history)
  await first
  await withActionEcho(qc, retry, run)
  assert.equal(calls, 1)
  assert.deepEqual(visible(history), history)
})

test('C1, C3: reassignment only matches the intended recipient', async () => {
  const line = assignmentLine('dev')
  await withActionEcho(qc, { ...retry, line, to: 'dev' }, async () => {})
  const message = { ...existing, id: 'assigned', kind: 'text', text: taskId + ' ' + line, to: 'dev' }
  assert.equal(visible([{ ...message, to: 'another' }]).length, 2)
  assert.deepEqual(visible([message]), [message])
})

test('C2: keep a failed operation in place and fold a multi-line error', async () => {
  const reason = '无法暂停\n任务已完成'
  const pending = withActionEcho(qc, { ...retry, line: '先暂停一下' }, async () => { throw new Error(reason) })
  const id = visible([])[0].id
  await assert.rejects(pending, /无法暂停/)
  const messages = visible([])
  assert.equal(messages.length, 1)
  assert.equal(messages[0].id, id)
  assert.equal(messages[0].localStatus, 'failed')
  assert.equal(messages[0].detail, reason)
  assert.doesNotMatch(messages[0].localError, /\n/)
})
