// T-37 unit tests: queue lane sorting, lane-index to project-wide move mapping, optimistic reorder, and tag normalization.
// Run from web/: node --test e2e/t37-queue.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyMoveToTasks,
  BOARD_LANES,
  computeDropSlotIndex,
  computeMovePayload,
  doneTasks,
  laneTasks,
  mergeQueuePositions,
  normalizePriority,
  normalizeSize,
  projectActivity,
  queueText,
} from '../src/lib/queue.ts'

const makeTask = (id, state, queuePos, extra = {}) => ({
  id,
  projectId: 'cc',
  kind: 'dev',
  title: `Task ${id}`,
  state,
  criteria: [],
  deps: [],
  reworkCount: 0,
  updatedAt: 1000,
  flags: [],
  queuePos,
  ...extra,
})

test('C1: laneTasks sorts by queuePos ascending and computeMovePayload places dragged ready task at exact lane index 1 (2nd)', () => {
  const tasks = [
    makeTask('T-19', 'developing', 1),
    makeTask('T-23', 'ready', 2),
    makeTask('T-20', 'verifying', 3),
    makeTask('T-26', 'ready', 4),
    makeTask('T-18', 'parked', 5),
    makeTask('T-21', 'awaiting_merge', 6),
    makeTask('T-16', 'parked', 7),
  ]

  assert.deepEqual(laneTasks(tasks, 'todo').map((t) => t.id), ['T-23', 'T-26', 'T-18', 'T-16'])
  assert.deepEqual(laneTasks(tasks, 'doing').map((t) => t.id), ['T-19'])
  assert.deepEqual(laneTasks(tasks, 'verify').map((t) => t.id), ['T-20'])
  assert.deepEqual(laneTasks(tasks, 'merge').map((t) => t.id), ['T-21'])

  // Drag T-16 (currently 4th in ready) to index 1 (2nd in ready).
  const payload = computeMovePayload(tasks, 'todo', 'T-16', 1)
  assert.deepEqual(payload, { position: 4 })

  const after = applyMoveToTasks(tasks, 'T-16', payload)
  assert.deepEqual(laneTasks(after, 'todo').map((t) => t.id), ['T-23', 'T-16', 'T-26', 'T-18'])
  // Other lanes keep their relative order untouched.
  assert.deepEqual(laneTasks(after, 'doing').map((t) => t.id), ['T-19'])
  assert.deepEqual(laneTasks(after, 'verify').map((t) => t.id), ['T-20'])
  assert.deepEqual(laneTasks(after, 'merge').map((t) => t.id), ['T-21'])
})

test('C1: dragging the first task in ready down to index 1 (2nd) and to the end works accurately', () => {
  const tasks = [
    makeTask('T-1', 'ready', 1),
    makeTask('T-2', 'ready', 2),
    makeTask('T-3', 'ready', 3),
    makeTask('T-4', 'ready', 4),
  ]

  const toSecond = computeMovePayload(tasks, 'todo', 'T-1', 1)
  const afterSecond = applyMoveToTasks(tasks, 'T-1', toSecond)
  assert.deepEqual(laneTasks(afterSecond, 'todo').map((t) => t.id), ['T-2', 'T-1', 'T-3', 'T-4'])

  const toEnd = computeMovePayload(afterSecond, 'todo', 'T-2', 3)
  const afterEnd = applyMoveToTasks(afterSecond, 'T-2', toEnd)
  assert.deepEqual(laneTasks(afterEnd, 'todo').map((t) => t.id), ['T-1', 'T-3', 'T-4', 'T-2'])
})

test('C4: pinning any open card moves it to index 0 of its lane without disturbing other lanes', () => {
  const tasks = [
    makeTask('T-23', 'ready', 1),
    makeTask('T-26', 'ready', 2),
    makeTask('T-19', 'developing', 3),
    makeTask('T-20', 'verifying', 4),
    makeTask('T-21', 'awaiting_merge', 5),
    makeTask('T-27', 'awaiting_merge', 6),
    makeTask('T-15', 'done', 0, { updatedAt: 5000 }),
  ]

  const pinnedReady = applyMoveToTasks(tasks, 'T-26', { top: true })
  assert.deepEqual(laneTasks(pinnedReady, 'todo').map((t) => t.id), ['T-26', 'T-23'])

  const pinnedMerge = applyMoveToTasks(pinnedReady, 'T-27', { top: true })
  assert.deepEqual(laneTasks(pinnedMerge, 'merge').map((t) => t.id), ['T-27', 'T-21'])
  assert.deepEqual(laneTasks(pinnedMerge, 'todo').map((t) => t.id), ['T-26', 'T-23'])
  assert.deepEqual(doneTasks(pinnedMerge).map((t) => t.id), ['T-15'])
})

test('C5: priority and size normalize missing values to medium and mergeQueuePositions syncs server queuePos', () => {
  assert.equal(normalizePriority(undefined), 'medium')
  assert.equal(normalizePriority('high'), 'high')
  assert.equal(normalizeSize(undefined), 'medium')
  assert.equal(normalizeSize('large'), 'large')

  const tasks = [makeTask('T-1', 'ready', 1), makeTask('T-2', 'ready', 2)]
  const merged = mergeQueuePositions(tasks, [
    { id: 'T-2', title: 'Task T-2', state: 'ready', kind: 'dev', priority: 'medium', size: 'medium', queuePos: 1 },
    { id: 'T-1', title: 'Task T-1', state: 'ready', kind: 'dev', priority: 'medium', size: 'medium', queuePos: 2 },
  ])
  assert.deepEqual(laneTasks(merged, 'todo').map((t) => t.id), ['T-2', 'T-1'])
})

test('C1/C2: todo and design lanes are sortable and computeDropSlotIndex resolves exact 0-based drop positions', () => {
  assert.deepEqual(
    BOARD_LANES.map((l) => [l.key, l.sortable]),
    [
      ['todo', true],
      ['design', true],
      ['doing', false],
      ['verify', false],
      ['merge', false],
      ['done', false],
      ['canceled', false],
    ],
  )
  // Four 100px cards with 8px gap -> centers at 50, 158, 266, 374. Midpoints: 104, 212, 320.
  const centers = [50, 158, 266, 374]
  assert.equal(computeDropSlotIndex(centers, 20), 0)
  assert.equal(computeDropSlotIndex(centers, 103), 0)
  assert.equal(computeDropSlotIndex(centers, 105), 1)
  assert.equal(computeDropSlotIndex(centers, 158), 1)
  assert.equal(computeDropSlotIndex(centers, 213), 2)
  assert.equal(computeDropSlotIndex(centers, 325), 3)
  assert.equal(computeDropSlotIndex(centers, 999), 3)
})

test('T-100 C3/C4: server rank and reason replace the previous snapshot even at the same board position', () => {
  const task = makeTask('T-1', 'ready', 8, { queueRank: 3, waiting: '槽位已满（4/4），等待槽位空出' })
  const [first] = mergeQueuePositions([task], [{ id: task.id, queuePos: 8, queueRank: 1, waiting: '等 T-87 合并后再开工' }])
  assert.equal(queueText(first), '队列第 1 位，等 T-87 合并后再开工')
  assert.equal(queueText({ ...first, waiting: undefined }), '队列第 1 位，等待槽位空出')
  const [started] = mergeQueuePositions([first], [{ id: task.id, queuePos: 8 }])
  assert.equal(queueText(started), '')
})

test('T-165 C3/C5/C6: dragging leaves waiting tasks unranked and displays the manual position', () => {
  const tasks = [
    makeTask('T-1', 'ready', 1, { queueRank: 1, queueReason: '高优先级 · 按创建顺序' }),
    makeTask('T-2', 'ready', 2, { queueWait: 'dependency', waiting: '依赖 T-12 还没完成，完成后自动重试' }),
    makeTask('T-3', 'ready', 3, { queueRank: 2, queueReason: '低优先级 · 按创建顺序' }),
  ]
  const result = applyMoveToTasks(tasks, 'T-3', { top: true })
  assert.deepEqual(result.map(t => t.queueRank), [2, undefined, 1])
  assert.match(queueText(result[2]), /队列第 1 位 · 手动调整顺序/)
  assert.equal(queueText(result[1]), '等待中 · 依赖 T-12 还没完成，完成后自动重试')
  const [released] = mergeQueuePositions([result[1]], [{ id: 'T-2', queuePos: 3, queueRank: 3, queueReason: '中优先级 · T-10 第 2 步' }])
  assert.match(queueText(released), /队列第 3 位 · 中优先级 · T-10 第 2 步/)
})

test('T-127 C2/C4: sidebar follows board cards and excludes holds even with stale ranks', () => {
  const tasks = [
    makeTask('T-1', 'developing', 1),
    makeTask('T-2', 'ready', 2, { queueRank: 1 }),
    makeTask('T-3', 'ready', 3, { queueRank: 2, queueWait: 'dependency' }),
    makeTask('T-4', 'ready', 4, { queueRank: 3, queueWait: 'quota' }),
    makeTask('T-5', 'ready', 5),
  ]
  assert.deepEqual(projectActivity(tasks), { running: 1, queued: 1, next: { id: 'T-2', title: 'Task T-2' } })
  assert.deepEqual(projectActivity(tasks.slice(2)), { running: 0, queued: 0, next: undefined })
})

test('T-246: sidebar follows refreshed ranks and skips stale terminal entries', () => {
  const tasks = [
    makeTask('T-1', 'ready', 1, { queueRank: 2 }),
    makeTask('T-2', 'ready', 2, { queueRank: 1 }),
  ]
  assert.equal(projectActivity(tasks).next.id, 'T-2')
  const moved = applyMoveToTasks(tasks, 'T-1', { top: true })
  assert.equal(projectActivity(moved).next.id, 'T-1')
  moved[0].state = 'done'
  assert.equal(projectActivity(moved).next.id, 'T-2')
  moved[1].state = 'canceled'
  assert.equal(projectActivity(moved).next, undefined)
})
