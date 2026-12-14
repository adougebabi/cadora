// T-191 unit tests: 验收中 lane, running filter, and the red dot on folded design/merge lanes.
// Run from web/: node --test e2e/t191-board.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { BOARD_LANES, hasLaneProblem, isRunningTask, laneOf } from '../src/lib/queue.ts'
import { DEFAULT_BOARD_LANE_VISIBILITY, hasHiddenLaneReminder, visibleBoardLanes } from '../src/lib/board-lanes.ts'

const task = (over) => ({ state: 'awaiting_approval', criteria: [], ...over })

test('C3: default board shows 待办 / 进行中 / 验收中', () => {
  assert.deepEqual(visibleBoardLanes(DEFAULT_BOARD_LANE_VISIBILITY).map(l => l.key), ['todo', 'doing', 'verify'])
  assert.equal(laneOf({ state: 'verifying' }), 'verify')
  assert.deepEqual(BOARD_LANES.map(l => l.key), ['todo', 'doing', 'verify', 'merge', 'done', 'canceled'])
})

test('运行中 covers both 进行中 and 验收中', () => {
  assert.equal(isRunningTask({ state: 'developing' }), true)
  assert.equal(isRunningTask({ state: 'verifying' }), true)
  assert.equal(isRunningTask({ state: 'awaiting_merge' }), false)
  // A prototype waiting for his confirmation sits in 进行中 but no bot is running.
  assert.equal(isRunningTask({ state: 'awaiting_approval' }), false)
})

test('C4: failed or blocked tasks are problems; a plain waiting design is not', () => {
  assert.equal(hasLaneProblem(task()), false)
  assert.equal(hasLaneProblem(task({ state: 'awaiting_merge' })), false)
  assert.equal(hasLaneProblem(task({ state: 'awaiting_merge', criteria: [{ id: 'C1', text: '', status: 'fail' }] })), true)
  assert.equal(hasLaneProblem(task({ state: 'awaiting_merge', criteria: [{ id: 'C1', text: '', status: 'pass' }] })), false)
  assert.equal(hasLaneProblem(task({ parkedReason: '合并冲突，交回开发' })), true)
  assert.equal(hasLaneProblem(task({ queueWait: 'quota' })), true)
  assert.equal(hasLaneProblem(task({ state: 'parked' })), true)
})

test('C4: red dot only on folded merge lanes holding problems', () => {
  assert.equal(hasHiddenLaneReminder('merge', false, 2), true)
  assert.equal(hasHiddenLaneReminder('merge', false, 0), false)
  assert.equal(hasHiddenLaneReminder('done', false, 3), false)
})
