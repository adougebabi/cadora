import test from 'node:test'
import assert from 'node:assert/strict'
import { formatActivityCount, projectActivity } from '../src/lib/queue.ts'

test('C1/C2: formatActivityCount matches pre-T-295 capsule text and omits zero/loading placeholders', () => {
  assert.equal(formatActivityCount({ running: 2, queued: 3 }), '2 运行中 · 3 排队')
  assert.equal(formatActivityCount({ running: 1, queued: 0 }), '1 运行中')
  assert.equal(formatActivityCount({ running: 0, queued: 4 }), '4 排队')
  assert.equal(formatActivityCount({ running: 0, queued: 0 }), '')
  assert.equal(formatActivityCount(undefined), '')
  assert.equal(formatActivityCount({}), '')
})

test('C1/C2: projectActivity counts real running subtasks and active queued tasks only', () => {
  const tasks = [
    { id: 'T-1', kind: 'parent', title: '父任务', state: 'developing' },
    { id: 'T-2', kind: 'dev', parentId: 'T-1', title: '子任务开发', state: 'developing' },
    { id: 'T-3', kind: 'dev', parentId: 'T-1', title: '子任务验收', state: 'verifying' },
    { id: 'T-4', kind: 'dev', title: '排队 1', state: 'ready', queueRank: 1 },
    { id: 'T-5', kind: 'dev', title: '排队 2', state: 'ready', queueRank: 2 },
    { id: 'T-6', kind: 'dev', title: '依赖等待', state: 'ready', queueRank: 3, queueWait: 'dependency' },
    { id: 'T-7', kind: 'dev', title: '已完成', state: 'done' },
  ]
  const activity = projectActivity(tasks)
  assert.equal(activity.running, 2)
  assert.equal(activity.queued, 2)
  assert.equal(formatActivityCount(activity), '2 运行中 · 2 排队')
})
