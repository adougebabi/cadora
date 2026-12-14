// T-96 unit tests: default hidden design/merge/done lanes, persistence, and reminder state.
// Run from web/: node --test e2e/t96-board-lanes.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BOARD_LANES_STORAGE_KEY,
  DEFAULT_BOARD_LANE_VISIBILITY,
  hasHiddenLaneReminder,
  loadBoardLaneVisibility,
  saveBoardLaneVisibility,
  toggleBoardLane,
  visibleBoardLanes,
} from '../src/lib/board-lanes.ts'

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  }
}

test('C1: merge and done are hidden by default; there is no design lane', () => {
  const storage = memoryStorage()
  const vis = loadBoardLaneVisibility('cadora', storage)
  assert.deepEqual(vis, DEFAULT_BOARD_LANE_VISIBILITY)
  assert.deepEqual(
    visibleBoardLanes(vis).map((l) => l.key),
    ['todo', 'doing', 'verify'],
  )
})

test('C2: toggling lanes keeps canonical flow order', () => {
  let vis = { ...DEFAULT_BOARD_LANE_VISIBILITY }
  vis = toggleBoardLane(vis, 'merge')
  assert.deepEqual(visibleBoardLanes(vis).map((l) => l.key), ['todo', 'doing', 'verify', 'merge'])

  vis = toggleBoardLane(vis, 'done')
  assert.deepEqual(visibleBoardLanes(vis).map((l) => l.key), ['todo', 'doing', 'verify', 'merge', 'done'])

  vis = toggleBoardLane(vis, 'merge')
  assert.deepEqual(visibleBoardLanes(vis).map((l) => l.key), ['todo', 'doing', 'verify', 'done'])
})

test('C3 (T-191 C4): red dot only on hidden design/merge lanes holding failed or blocked tasks', () => {

  assert.equal(hasHiddenLaneReminder('merge', false, 0), false)
  assert.equal(hasHiddenLaneReminder('merge', false, 3), true)
  assert.equal(hasHiddenLaneReminder('merge', true, 3), false)

  assert.equal(hasHiddenLaneReminder('done', false, 5), false)
  assert.equal(hasHiddenLaneReminder('done', true, 5), false)
})

test('C4: lane visibility persists per project and tolerates corrupt storage', () => {
  const storage = memoryStorage()
  saveBoardLaneVisibility('cadora', { merge: false, done: true, canceled: true }, storage)
  saveBoardLaneVisibility('cc', { merge: true, done: false, canceled: false }, storage)

  assert.deepEqual(loadBoardLaneVisibility('cadora', storage), { merge: false, done: true, canceled: true })
  assert.deepEqual(loadBoardLaneVisibility('cc', storage), { merge: true, done: false, canceled: false })
  assert.deepEqual(loadBoardLaneVisibility('other', storage), DEFAULT_BOARD_LANE_VISIBILITY)

  const corrupt = memoryStorage({ [BOARD_LANES_STORAGE_KEY]: '{not-json' })
  assert.deepEqual(loadBoardLaneVisibility('cadora', corrupt), DEFAULT_BOARD_LANE_VISIBILITY)

  const invalidFields = memoryStorage({
    [BOARD_LANES_STORAGE_KEY]: JSON.stringify({ cadora: { design: 'yes', merge: true, done: 1 } }),
  })
  // A saved design entry from before the design lane was removed is dropped.
  assert.deepEqual(loadBoardLaneVisibility('cadora', invalidFields), { merge: true, done: false, canceled: false })

  assert.deepEqual(loadBoardLaneVisibility('cadora', null), DEFAULT_BOARD_LANE_VISIBILITY)
})
