import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeSubtasks } from '../src/lib/queue.ts'

test('C1 当子任务的优先级和难度不同时，应取最高优先级并统计各档难度', () => {
  const children = [
    { state: 'done', priority: 'high', size: 'small' },
    { state: 'developing', priority: 'low', size: 'large' },
    { state: 'ready', priority: 'medium', size: 'medium' },
    { state: 'triage' },
  ]
  assert.deepEqual(summarizeSubtasks(children), {
    highest: 'high', counts: { small: 1, medium: 2, large: 1 }, status: 'active',
  })
  assert.equal(summarizeSubtasks([children[1]]).highest, 'low')
  assert.equal(summarizeSubtasks([]).highest, undefined)
})

test('C4 当子任务有阻塞时，应优先提示，只有全部完成时才显示完成', () => {
  const status = (...states) => summarizeSubtasks(states.map(state => ({ state }))).status
  assert.equal(status('developing', 'parked'), 'blocked')
  assert.equal(status('paused', 'done'), 'blocked')
  assert.equal(status('done', 'done'), 'done')
  assert.equal(status('done', 'canceled'), 'active')
  assert.equal(status('canceled', 'canceled'), 'done')
  assert.equal(status('parked', 'canceled'), 'blocked')
  assert.equal(status('triage'), 'active')
  assert.equal(status(), 'active')
})
