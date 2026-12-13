import test from 'node:test'
import assert from 'node:assert/strict'
import { runningTaskCount } from '../src/lib/queue.ts'

test('首页统计正在工作的子任务，排除父任务、等待和已完成任务', () => {
  const tasks = [
    { kind: 'parent', state: 'developing' },
    { kind: 'dev', parentId: 'T-1', state: 'developing' },
    { kind: 'dev', parentId: 'T-1', state: 'verifying' },
    { kind: 'design', state: 'designing' },
    { kind: 'dev', state: 'ready' },
    { kind: 'dev', state: 'paused' },
    { kind: 'dev', state: 'done' },
  ]
  assert.equal(runningTaskCount(tasks), 3)
  assert.equal(runningTaskCount(tasks.slice(4)), 0)
  assert.equal(runningTaskCount([]), 0)
})
