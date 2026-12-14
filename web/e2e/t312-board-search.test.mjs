// T-312 unit tests: board search ID matching (tolerant T-/case/spaces/#), subtask parent matching, scroll target, and mobile tab routing.
// Run from web/: node --test e2e/t312-board-search.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { boardCards, laneCards, subtasksByParent } from '../src/lib/queue.ts'
import {
  buildBoardSearchState,
  findBestMobileTab,
  findSearchScrollTarget,
  isExactTaskIdMatch,
  matchesTaskId,
  matchesTaskSearch,
} from '../src/lib/board-search.ts'

const bots = [
  { id: 'dev-1', projectId: 'cadora', role: 'dev', name: 'Codex Bot', engine: 'Codex', status: 'working', lastSeen: 0, costToday: 0, enabled: true, avatar: { seed: 1, shape: 'round' } },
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

const allTasks = [
  task('T-305', 'ready', { kind: 'parent', title: '看板交互优化批次' }),
  task('T-306', 'developing', { parentId: 'T-305', title: '看板搜索支持任务编号', botId: 'dev-1', queuePos: 1 }),
  task('T-307', 'ready', { parentId: 'T-305', title: '设计列归集设计任务', queuePos: 2 }),
  task('T-310', 'ready', { title: '清理空间缓存', labels: ['优化'], queuePos: 3 }),
  task('T-1306', 'ready', { title: '历史编号回归验证', queuePos: 4 }),
  task('T-189', 'done', { kind: 'parent', title: 'PC 端 UI 改版' }),
  task('T-193', 'done', { parentId: 'T-189', title: 'PC 知识页标签顺序与分组限高' }),
]

const subtasks = subtasksByParent(allTasks)
const cards = boardCards(allTasks, subtasks)

test('C1/C2: tolerant task ID matching handles prefix, case, spaces, and #', () => {
  for (const q of ['306', 'T-306', 't-306', '  T-306  ', ' 306 ', '#306', '#T-306', '#t-306', '# 306', '＃T-306', 'T306', 't306', 'T 306']) {
    assert.equal(matchesTaskId('T-306', q), true, `expected ${q} to match T-306`)
    assert.equal(isExactTaskIdMatch('T-306', q), true, `expected ${q} to exact-match T-306`)
  }
  assert.equal(matchesTaskId('T-306', '30'), true)
  assert.equal(isExactTaskIdMatch('T-306', '30'), false)
  assert.equal(matchesTaskId('T-1306', '306'), true)
  assert.equal(isExactTaskIdMatch('T-1306', '306'), false)
  assert.equal(matchesTaskId('T-306', '#'), false)
  assert.equal(matchesTaskId('T-306', '999'), false)
})

test('C1/C2/C3: searching subtask ID keeps its parent card visible and indexes the matched subtask', () => {
  for (const q of ['306', 'T-306', 't-306', ' #t-306 ']) {
    const state = buildBoardSearchState(cards, subtasks, q, { bots })
    assert.equal(state.active, true)
    assert.equal(state.directCardIds.has('T-305'), false)
    assert.deepEqual([...(state.matchedSubtasksByParent.get('T-305') ?? [])], ['T-306'])

    const target = findSearchScrollTarget(cards, subtasks, state, q)
    assert.deepEqual(target, { kind: 'subtask', taskId: 'T-306', parentId: 'T-305' })
  }
})

test('C4: title, assignee, and label searches continue to match both standalone cards and subtasks', () => {
  assert.equal(matchesTaskSearch(allTasks[3], '空间缓存', { bots }), true)
  assert.equal(matchesTaskSearch(allTasks[3], '优化', { bots }), true)
  assert.equal(matchesTaskSearch(allTasks[1], 'Codex Bot', { bots }), true)

  const subTitleState = buildBoardSearchState(cards, subtasks, '分组限高', { bots })
  assert.deepEqual([...(subTitleState.matchedSubtasksByParent.get('T-189') ?? [])], ['T-193'])
  assert.deepEqual(findSearchScrollTarget(cards, subtasks, subTitleState, '分组限高'), {
    kind: 'subtask',
    taskId: 'T-193',
    parentId: 'T-189',
  })

  const parentTitleState = buildBoardSearchState(cards, subtasks, '交互优化批次', { bots })
  assert.equal(parentTitleState.directCardIds.has('T-305'), true)
  assert.equal(parentTitleState.matchedSubtasksByParent.has('T-305'), false)
})

test('C5: mobile tab picker routes to the tab holding the exact ID match or first match', () => {
  const mobileTabs = {
    todo: laneCards(cards, 'todo'),
    doing: laneCards(cards, 'doing'),
    verify: laneCards(cards, 'verify'),
    design: laneCards(cards, 'design'),
    merge: laneCards(cards, 'merge'),
    done: laneCards(cards, 'done'),
  }
  // T-1306 is in todo (partial match for 306), while exact match T-306 is under T-305 in doing.
  const state306 = buildBoardSearchState(cards, subtasks, '306', { bots })
  assert.equal(findBestMobileTab(mobileTabs, 'todo', subtasks, state306, '306'), 'doing')

  // T-193 is under T-189 in done.
  const state193 = buildBoardSearchState(cards, subtasks, 't-193', { bots })
  assert.equal(findBestMobileTab(mobileTabs, 'todo', subtasks, state193, 't-193'), 'done')
})

test('C6: clearing search returns inactive state with no highlights or scroll target', () => {
  const empty = buildBoardSearchState(cards, subtasks, '   ', { bots })
  assert.equal(empty.active, false)
  assert.equal(empty.directCardIds.size, 0)
  assert.equal(empty.matchedSubtasksByParent.size, 0)
  assert.equal(findSearchScrollTarget(cards, subtasks, empty, ''), null)
})
