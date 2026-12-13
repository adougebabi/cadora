// T-47 unit tests: sub-tasks fold under their parent on the board, progress counts, execution order.
// Run from web/: node --test e2e/t47-subtasks.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { computeMovePayload, doneTasks, laneTasks, isBlockedSubtask, blockedReason, subtaskProgress, subtasksByParent } from '../src/lib/queue.ts'

const task = (id, state, queuePos, extra = {}) => ({
  id, projectId: 'cc', kind: 'dev', title: id, state, criteria: [], deps: [], reworkCount: 0, updatedAt: 1000, flags: [], queuePos, ...extra,
})

const tasks = [
  task('T-1', 'ready', 1),
  task('T-2', 'ready', 2, { parentId: 'T-1' }),
  task('T-3', 'developing', 3, { parentId: 'T-1' }),
  task('T-4', 'done', 0, { parentId: 'T-1' }),
  task('T-5', 'ready', 4),
  task('T-6', 'ready', 5, { parentId: 'T-404' }), // parent not in the list: keeps its own card
]

test('C3: folded sub-tasks never get their own card in any lane', () => {
  assert.deepEqual(laneTasks(tasks, 'todo').map((t) => t.id), ['T-1', 'T-5', 'T-6'])
  assert.deepEqual(laneTasks(tasks, 'doing').map((t) => t.id), [])
  assert.deepEqual(doneTasks(tasks).map((t) => t.id), [])
})

test('C3: sub-tasks are grouped under their parent in queue order, finished last', () => {
  const m = subtasksByParent(tasks)
  assert.deepEqual(m.get('T-1').map((t) => t.id), ['T-2', 'T-3', 'T-4'])
})

test('C1/C4: progress counts done over total, canceled stays incomplete', () => {
  assert.deepEqual(subtaskProgress(subtasksByParent(tasks).get('T-1')), { done: 1, total: 3, allDone: false })
  assert.deepEqual(subtaskProgress([{ state: 'done' }, { state: 'done' }, { state: 'canceled' }]), { done: 2, total: 3, allDone: false })
  assert.equal(subtaskProgress([]).allDone, false)
})

test('T-163 C4 当依赖跨状态时，应先列出设计和其他前置任务，忽略外部依赖', () => {
  const children = [
    task('T-2', 'developing', 1, { deps: ['T-3', 'T-4'] }),
    task('T-3', 'ready', 2, { deps: ['T-5'] }),
    task('T-4', 'parked', 3, { deps: ['T-99'] }),
    task('T-5', 'done', 0, { kind: 'design' }),
  ].map(child => ({ ...child, parentId: 'T-1' }))
  const order = () => subtasksByParent(children).get('T-1').map(t => t.id)
  assert.deepEqual(order(), ['T-4', 'T-5', 'T-3', 'T-2'])
  children[3].deps = ['T-3']
  assert.deepEqual(order(), ['T-4', 'T-2', 'T-3', 'T-5'])
})

test('T-163 C1/C5 当子任务正常排队或已结束时，应忽略等待文案', () => {
  for (const state of ['parked', 'paused', 'awaiting_approval']) assert.ok(isBlockedSubtask({ state }))
  assert.ok(isBlockedSubtask({ state: 'ready', queueWait: 'quota', waiting: '额度不足' }))
  assert.equal(blockedReason({ waiting: '额度不足', parkedReason: '旧原因' }), '额度不足')
  assert.equal(blockedReason({ parkedReason: '执行失败\n日志' }), '执行失败')
  assert.equal(isBlockedSubtask({ state: 'ready', waiting: '马上开始' }), false)
  assert.equal(isBlockedSubtask({ state: 'done', parkedReason: '旧原因' }), false)
})

test('drag positions use the visible (folded) lane', () => {
  // Dropping T-5 at the top of the visible todo lane puts it first in the project queue.
  assert.deepEqual(computeMovePayload(tasks, 'todo', 'T-5', 0), { top: true })
  // Dropping T-1 below T-5 (visible index 1) puts it before T-6.
  assert.deepEqual(computeMovePayload(tasks, 'todo', 'T-1', 1), { position: 4 })
})
