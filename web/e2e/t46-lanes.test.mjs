// T-46 unit tests: the restored five-column board (todo / design / doing / merge / done) and in-lane moves.
// Run from web/: node --test e2e/t46-lanes.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { applyMoveToTasks, BOARD_LANES, computeMovePayload, laneOf, laneTasks } from '../src/lib/queue.ts'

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

const ALL_STATES = [
  'triage', 'designing', 'awaiting_approval', 'ready', 'contracting', 'developing', 'verifying',
  'awaiting_merge', 'integrating', 'investigating', 'done', 'parked', 'paused', 'canceled',
]

test('C1: lanes and groups match the original board', () => {
  assert.deepEqual(
    BOARD_LANES.map((l) => [l.key, [...l.states]]),
    [
      ['todo', ['triage', 'ready', 'parked', 'paused']],
      ['design', ['awaiting_approval']],
      ['doing', ['designing', 'contracting', 'developing', 'integrating', 'investigating']],
      ['verify', ['verifying']],
      ['merge', ['awaiting_merge']],
      ['done', ['done']],
      ['canceled', ['canceled']],
    ],
  )
  // Every state lands in exactly one lane.
  for (const state of ALL_STATES) {
    const hits = BOARD_LANES.filter((l) => l.states.includes(state)).length
    assert.equal(hits, 1, state)
  }
  assert.equal(laneOf({ state: 'awaiting_approval' }), 'design')
})

test('C2: dragging inside the design lane only reorders the design lane', () => {
  const tasks = [
    makeTask('T-1', 'ready', 1),
    makeTask('T-2', 'awaiting_approval', 2),
    makeTask('T-3', 'developing', 3),
    makeTask('T-4', 'awaiting_approval', 4),
    makeTask('T-5', 'ready', 5),
    makeTask('T-6', 'awaiting_approval', 6),
  ]
  assert.deepEqual(laneTasks(tasks, 'design').map((t) => t.id), ['T-2', 'T-4', 'T-6'])

  const toFirst = computeMovePayload(tasks, 'design', 'T-6', 0)
  assert.deepEqual(toFirst, { top: true })
  const a = applyMoveToTasks(tasks, 'T-6', toFirst)
  assert.deepEqual(laneTasks(a, 'design').map((t) => t.id), ['T-6', 'T-2', 'T-4'])

  const toSecond = computeMovePayload(a, 'design', 'T-4', 1)
  const b = applyMoveToTasks(a, 'T-4', toSecond)
  assert.deepEqual(laneTasks(b, 'design').map((t) => t.id), ['T-6', 'T-4', 'T-2'])

  const toEnd = computeMovePayload(b, 'design', 'T-6', 2)
  const c = applyMoveToTasks(b, 'T-6', toEnd)
  assert.deepEqual(laneTasks(c, 'design').map((t) => t.id), ['T-4', 'T-2', 'T-6'])

  // Other lanes keep their order.
  assert.deepEqual(laneTasks(c, 'todo').map((t) => t.id), ['T-1', 'T-5'])
  assert.deepEqual(laneTasks(c, 'doing').map((t) => t.id), ['T-3'])
})

test('C3: locked lanes follow the system order: queue for doing/merge, latest finished first for done', () => {
  const tasks = [
    makeTask('T-1', 'verifying', 2),
    makeTask('T-2', 'developing', 1),
    makeTask('T-3', 'integrating', 4),
    makeTask('T-4', 'awaiting_merge', 3),
    makeTask('T-5', 'done', 0, { updatedAt: 10 }),
    makeTask('T-6', 'done', 0, { updatedAt: 30 }),
    makeTask('T-7', 'done', 0, { updatedAt: 20 }),
  ]
  assert.deepEqual(laneTasks(tasks, 'doing').map((t) => t.id), ['T-2', 'T-3'])
  assert.deepEqual(laneTasks(tasks, 'verify').map((t) => t.id), ['T-1'])
  assert.deepEqual(laneTasks(tasks, 'merge').map((t) => t.id), ['T-4'])
  assert.deepEqual(laneTasks(tasks, 'done').map((t) => t.id), ['T-6', 'T-7', 'T-5'])
})

test('a filtered lane moves relative to visible cards using the full project queue', () => {
  const tasks = [
    makeTask('T-1', 'ready', 1),
    makeTask('T-2', 'ready', 2),
    makeTask('T-3', 'developing', 3),
    makeTask('T-4', 'ready', 4),
    makeTask('T-5', 'ready', 5),
  ]
  const visible = [tasks[0], tasks[3]]
  const move = computeMovePayload(tasks, 'todo', 'T-1', 1, visible)
  assert.deepEqual(move, { position: 4 })
  const order = applyMoveToTasks(tasks, 'T-1', move)
  assert.deepEqual(laneTasks(order, 'todo').map((task) => task.id), ['T-2', 'T-4', 'T-1', 'T-5'])
})

test('T-77 C5: unmapped states are excluded and warned once across repeated lane reads', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const tasks = [makeTask('T-1', 'future_step', 1), makeTask('T-2', 'canceled', 2)]
  for (const lane of BOARD_LANES) assert.deepEqual(laneTasks(tasks, lane.key), lane.key === 'canceled' ? [tasks[1]] : [])
  assert.equal(warn.mock.callCount(), 1)
  assert.ok(warn.mock.calls[0].arguments.includes('future_step'))
})

test('active designs get one card each while their parent keeps its lane and children', () => {
  const parent = makeTask('P', 'triage', 1, { kind: 'parent' })
  const base = [parent, makeTask('child', 'developing', 2, { parentId: 'P' }),
    ...['ready', 'developing', 'verifying', 'done'].map(state => makeTask(state, state, 3))]
  const designs = ['awaiting_approval', 'awaiting_approval', 'designing', 'ready', 'ready']
    .map((state, i) => makeTask('D' + i, state, i + 1, { kind: 'design', parentId: 'P' }))
  const tasks = [...base, ...designs]
  assert.deepEqual(laneTasks(base, 'design'), [])
  assert.deepEqual(laneTasks(tasks, 'design').map(t => t.id), designs.map(t => t.id))
  for (const key of ['todo', 'doing', 'verify', 'merge', 'done']) {
    assert.deepEqual(laneTasks(tasks, key), laneTasks(base, key))
  }
  assert.deepEqual(laneTasks(designs, 'design').map(t => t.id), designs.map(t => t.id))
})
