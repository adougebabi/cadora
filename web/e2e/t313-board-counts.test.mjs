// T-313 unit tests: shared board counts across top status pills, lane toggles, column headers, and mobile tabs.
// Run from web/: node --test e2e/t313-board-counts.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { BOARD_LANES, boardCards, laneCards, needsIntervention, subtasksByParent } from '../src/lib/queue.ts'
import { labelKey } from '../src/lib/labels.ts'
import { buildBoardSearchState } from '../src/lib/board-search.ts'
import {
  boardCardCount,
  computeBoardCounts,
  groupTasksByLane,
  statusFilterCount,
} from '../src/lib/board-counts.ts'

const bots = [
  { id: 'dev-1', projectId: 'cadora', role: 'dev', name: 'Codex Bot', engine: 'Codex', status: 'working', lastSeen: 0, costToday: 0, enabled: true, avatar: { seed: 1, shape: 'round' } },
  { id: 'dev-2', projectId: 'cadora', role: 'dev', name: 'Claude Bot', engine: 'Claude Code', status: 'working', lastSeen: 0, costToday: 0, enabled: true, avatar: { seed: 2, shape: 'round' } },
  { id: 'des-1', projectId: 'cadora', role: 'design', name: '阿绘', engine: 'Claude Code', status: 'waiting', lastSeen: 0, costToday: 0, enabled: true, avatar: { seed: 3, shape: 'blob' } },
]

const task = (id, state, extra = {}) => ({
  id,
  projectId: 'cadora',
  kind: 'dev',
  title: `任务 ${id}`,
  state,
  criteria: [],
  deps: [],
  reworkCount: 0,
  updatedAt: 1000,
  flags: [],
  ...extra,
})

const sampleTasks = [
  // todo (2): 1 ready, 1 parked (needsIntervention)
  task('T-101', 'ready', { botId: 'dev-1', labels: ['优化'], queuePos: 1 }),
  task('T-102', 'parked', { botId: 'dev-2', labels: ['bug'], queuePos: 2 }),
  // design (2): 1 awaiting_approval (needsIntervention), 1 designing (should NOT be counted in 运行中/进行中)
  task('T-103', 'awaiting_approval', { kind: 'design', botId: 'des-1', labels: ['体验'], queuePos: 3 }),
  task('T-104', 'designing', { kind: 'design', botId: 'des-1', labels: ['体验'], queuePos: 4 }),
  // doing (3): 1 developing, 1 integrating, 1 active parent with folded subtasks including T-306
  task('T-105', 'developing', { botId: 'dev-1', labels: ['bug'], queuePos: 5 }),
  task('T-106', 'integrating', { botId: 'dev-2', labels: ['优化'], queuePos: 6 }),
  task('T-305', 'ready', { kind: 'parent', title: '看板交互优化批次' }),
  task('T-306', 'developing', { parentId: 'T-305', title: '看板搜索支持编号', botId: 'dev-1', labels: ['体验'], queuePos: 7 }),
  task('T-307', 'ready', { parentId: 'T-305', title: '看板设计列归集', botId: 'dev-2', queuePos: 8 }),
  // verify (1): verifying (in 验收中, should NOT inflate 运行中 relative to 进行中)
  task('T-107', 'verifying', { botId: 'dev-1', labels: ['bug'], queuePos: 9 }),
  // merge (1): awaiting_merge
  task('T-108', 'awaiting_merge', { botId: 'dev-2', labels: ['优化'], queuePos: 10 }),
  // done (2): 1 standalone done, 1 done parent with done child
  task('T-109', 'done', { botId: 'dev-1', labels: ['bug'], updatedAt: 2000 }),
  task('T-189', 'done', { kind: 'parent', title: 'PC 端 UI 改版', updatedAt: 3000 }),
  task('T-193', 'done', { parentId: 'T-189', title: '知识页分组限高', botId: 'dev-1', labels: ['体验'], updatedAt: 3000 }),
  // canceled standalone task: only counted in the canceled lane
  task('T-110', 'canceled', { botId: 'dev-1', labels: ['bug'] }),
]

function evaluateBoard(tasks, { label, query = '', filter = 0 } = {}) {
  const subtasks = subtasksByParent(tasks)
  const cards = boardCards(tasks, subtasks)
  const labeled = !label
    ? cards
    : cards.filter((card) => {
        const has = (item) => item.labels?.some((l) => labelKey(l) === labelKey(label))
        return has(card) || subtasks.get(card.id)?.some(has)
      })
  const topLevel = BOARD_LANES.flatMap((l) => laneCards(labeled, l.key))
  const searchState = buildBoardSearchState(topLevel, subtasks, query, { bots })
  const searched = !searchState.active
    ? topLevel
    : topLevel.filter((card) => searchState.directCardIds.has(card.id) || searchState.matchedSubtasksByParent.has(card.id))
  const baseLanes = groupTasksByLane(searched)
  const filterPredicates = [
    () => true,
    needsIntervention,
    (card) => (card.kind === 'parent' ? baseLanes.doing.some((c) => c.id === card.id) : card.state === 'developing' || card.state === 'verifying' || card.state === 'integrating' || card.state === 'designing'),
  ]
  const lanes = filter === 0 ? baseLanes : groupTasksByLane(searched.filter(filterPredicates[filter]))
  const counts = computeBoardCounts(lanes, baseLanes)
  return { lanes, counts }
}

test('C1/C2: unfiltered board counts match lane headers exactly and keep PC & mobile unified', () => {
  const { lanes, counts } = evaluateBoard(sampleTasks)
  const laneSum = BOARD_LANES.filter(l => l.key !== 'canceled').reduce((sum, lane) => sum + lanes[lane.key].length, 0)

  assert.deepEqual(counts.lanes, {
    todo: 2,
    design: 2,
    doing: 3,
    verify: 1,
    merge: 1,
    done: 2,
    canceled: 1,
  })
  assert.equal(counts.all, laneSum)
  assert.equal(counts.all, 11)
  assert.equal(boardCardCount(sampleTasks), counts.all)
  assert.equal(counts.running, counts.lanes.doing)
  assert.equal(counts.running, 3)
  assert.equal(counts.intervention, 2)
  assert.equal(statusFilterCount(counts, 'all'), 11)
  assert.equal(statusFilterCount(counts, 'intervention'), 2)
  assert.equal(statusFilterCount(counts, 'running'), 3)
})

test('C3: searching 306 or T-306 updates top counts and lane counts in lockstep', () => {
  for (const query of ['306', 'T-306']) {
    const { lanes, counts } = evaluateBoard(sampleTasks, { query })
    const laneSum = BOARD_LANES.filter(l => l.key !== 'canceled').reduce((sum, lane) => sum + lanes[lane.key].length, 0)
    assert.equal(counts.all, 1)
    assert.equal(counts.all, laneSum)
    assert.equal(counts.running, counts.lanes.doing)
    assert.equal(counts.lanes.doing, 1)
    assert.equal(counts.lanes.todo, 0)
    assert.equal(counts.lanes.design, 0)
    assert.equal(counts.lanes.verify, 0)
    assert.equal(counts.lanes.merge, 0)
    assert.equal(counts.lanes.done, 0)
    assert.equal(counts.intervention, 0)
  }

  // Searching an unmatched ID zeroes both top counts and all lane counts (reproduces 2-I-87.png bug).
  const empty = evaluateBoard(sampleTasks, { query: '9999' })
  assert.equal(empty.counts.all, 0)
  assert.equal(empty.counts.intervention, 0)
  assert.equal(empty.counts.running, 0)
  assert.deepEqual(empty.counts.lanes, {
    todo: 0,
    design: 0,
    doing: 0,
    verify: 0,
    merge: 0,
    done: 0,
    canceled: 0,
  })
})

test('C4: filtering by label or searching by assignee updates top counts and lane counts in lockstep', () => {
  // Label filter: 体验 matches T-103 (design), T-104 (design), T-305 (via child T-306, doing), T-189 (via child T-193, done)
  const byLabel = evaluateBoard(sampleTasks, { label: '体验' })
  assert.deepEqual(byLabel.counts.lanes, {
    todo: 0,
    design: 2,
    doing: 1,
    verify: 0,
    merge: 0,
    done: 1,
    canceled: 0,
  })
  assert.equal(byLabel.counts.all, 4)
  assert.equal(byLabel.counts.running, byLabel.counts.lanes.doing)
  assert.equal(byLabel.counts.intervention, 1)

  // Assignee search: Claude Bot matches T-102 (parked, todo), T-106 (integrating, doing), T-305 (via child T-307, doing), T-108 (merge)
  const byAssignee = evaluateBoard(sampleTasks, { query: 'Claude Bot' })
  assert.deepEqual(byAssignee.counts.lanes, {
    todo: 1,
    design: 0,
    doing: 2,
    verify: 0,
    merge: 1,
    done: 0,
    canceled: 0,
  })
  assert.equal(byAssignee.counts.all, 4)
  assert.equal(byAssignee.counts.running, byAssignee.counts.lanes.doing)
  assert.equal(byAssignee.counts.intervention, 1)
})

test('active design subtask promoted to design lane is included consistently in lane and total counts', () => {
  const tasksWithDesignChild = [
    task('P-1', 'ready', { kind: 'parent' }),
    task('C-1', 'developing', { parentId: 'P-1' }),
    task('D-1', 'awaiting_approval', { kind: 'design', parentId: 'P-1' }),
  ]
  const { counts } = evaluateBoard(tasksWithDesignChild)
  assert.deepEqual(counts.lanes, {
    todo: 0,
    design: 1,
    doing: 1,
    verify: 0,
    merge: 0,
    done: 0,
    canceled: 0,
  })
  assert.equal(counts.all, 2)
  assert.equal(counts.running, 1)
  assert.equal(counts.intervention, 1)
  assert.equal(boardCardCount(tasksWithDesignChild), 2)
})
