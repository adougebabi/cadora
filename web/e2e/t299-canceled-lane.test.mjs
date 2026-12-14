// T-299 unit tests: canceled tasks live only in the hidden-by-default 已取消 lane; other lanes and counts stay put.
// Run from web/: node --test e2e/t299-canceled-lane.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { boardCards, subtasksByParent, subtaskProgress } from '../src/lib/queue.ts'
import { computeBoardCounts, groupTasksByLane } from '../src/lib/board-counts.ts'
import {
  DEFAULT_BOARD_LANE_VISIBILITY,
  loadBoardLaneVisibility,
  saveBoardLaneVisibility,
  toggleBoardLane,
  visibleBoardLanes,
} from '../src/lib/board-lanes.ts'

const task = (id, state, extra = {}) => ({
  id, projectId: 'cadora', kind: 'dev', title: `任务 ${id}`, state,
  criteria: [], deps: [], reworkCount: 0, updatedAt: 1000, flags: [], ...extra,
})

const parentGroup = [
  task('T-28', 'ready', { kind: 'parent', title: '收藏功能上线' }),
  task('T-17', 'developing', { parentId: 'T-28', botId: 'dev-1' }),
  task('T-25', 'done', { parentId: 'T-28', botId: 'dev-1' }),
]
const others = [
  task('T-101', 'ready', { queuePos: 1 }),
  task('T-105', 'developing', { botId: 'dev-1', queuePos: 2 }),
  task('T-109', 'done', { updatedAt: 2000 }),
]
const canceled = [
  task('T-291', 'canceled', { parentId: 'T-28', updatedAt: 1100 }),
  task('T-292', 'canceled', { updatedAt: 1300 }),
  task('T-293', 'canceled', { parentId: 'T-28', updatedAt: 1200 }),
]

function board(tasks) {
  const children = subtasksByParent(tasks)
  return groupTasksByLane(boardCards(tasks, children))
}

test('C1: canceled tasks, including ones under a parent, only land in the canceled lane', () => {
  const lanes = board([...parentGroup, ...others, ...canceled])
  for (const [key, cards] of Object.entries(lanes)) {
    const ids = cards.map(t => t.id).filter(id => canceled.some(c => c.id === id))
    assert.deepEqual(ids, key === 'canceled' ? ['T-292', 'T-293', 'T-291'] : [], `lane ${key}`)
  }
  // The parent keeps its own lane; canceled children do not drag it into 已取消 or 进行中 twice.
  assert.ok(lanes.doing.some(t => t.id === 'T-28'))
  assert.equal(lanes.canceled.find(t => t.id === 'T-291').parentId, 'T-28')
})

test('C2/C3: canceled lane is hidden by default, toggles on/off and is remembered per project', () => {
  const map = new Map()
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }
  assert.equal(DEFAULT_BOARD_LANE_VISIBILITY.canceled, false)
  let vis = loadBoardLaneVisibility('cadora', storage)
  assert.ok(!visibleBoardLanes(vis).some(l => l.key === 'canceled'))
  vis = toggleBoardLane(vis, 'canceled')
  saveBoardLaneVisibility('cadora', vis, storage)
  assert.equal(loadBoardLaneVisibility('cadora', storage).canceled, true)
  assert.equal(visibleBoardLanes(loadBoardLaneVisibility('cadora', storage)).at(-1).key, 'canceled')
  assert.equal(loadBoardLaneVisibility('cc', storage).canceled, false)
  vis = toggleBoardLane(vis, 'canceled')
  saveBoardLaneVisibility('cadora', vis, storage)
  assert.ok(!visibleBoardLanes(loadBoardLaneVisibility('cadora', storage)).some(l => l.key === 'canceled'))
})

test('C5: adding canceled tasks leaves every other lane and count unchanged', () => {
  const without = computeBoardCounts(board([...parentGroup, ...others]))
  const withCanceled = computeBoardCounts(board([...parentGroup, ...others, ...canceled]))
  assert.equal(withCanceled.lanes.canceled, 3)
  assert.deepEqual({ ...withCanceled, lanes: { ...withCanceled.lanes, canceled: 0 } }, without)
  // Parent progress counts the remaining work only.
  const live = subtasksByParent([...parentGroup, ...canceled].filter(t => t.state !== 'canceled')).get('T-28')
  assert.deepEqual(subtaskProgress(live), { done: 1, total: 2, allDone: false })
})
