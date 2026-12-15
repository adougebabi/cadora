// From web/: node --test e2e/t226-task-detail.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { criterionStatus, runTimeline, taskDependencies } from '../src/lib/task-detail.ts'

test('验收标准只显示明确的逐条结论', () => {
  assert.equal(criterionStatus({ status: 'pass' }), 'pass')
  assert.equal(criterionStatus({ status: 'fail' }), 'fail')
  for (const status of [undefined, 'suggested', 'skip', 'unknown']) {
    assert.equal(criterionStatus({ status }), 'pending')
  }
})

test('父任务与自身不进入依赖关系，重复前置只显示一次', () => {
  const task = { id: 'T-2', parentId: 'T-1', deps: ['未知', 'T-1', 'T-2', 'T-3', 'T-3'] }
  const child = { id: 'T-4', deps: ['T-2'] }
  assert.deepEqual(taskDependencies(task, [task, { id: 'T-1', deps: ['T-2'] }, child]),
    { deps: ['T-3'], dependents: [child] })
})

test('重跑时按阶段排列，最新运行按时间和接口顺序选取', () => {
  const retry = { kind: 'dev', startedAt: 3 }
  const merge = { kind: 'integrate', startedAt: 3 }
  const verify = { kind: 'verify', startedAt: 2 }
  const first = { kind: 'dev', startedAt: 1 }
  assert.deepEqual(runTimeline([retry, merge, verify, first]),
    { newest: retry, timeline: [first, retry, verify, merge] })
})

test('真实详情组件渲染验收、检查、依赖、费用、提交和运行摘要', async t => {
  const server = await createServer({
    configFile: false,
    resolve: { alias: { '@': path.resolve(import.meta.dirname, '../src') } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { renderTask } = await server.ssrLoadModule('/src/pages/task-preview.tsx')
  const { api } = await server.ssrLoadModule('/src/mock/api.ts')
  const task = await api.task('T-91193')
  const html = await renderTask(task)
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.equal(text.match(/验收通过/g)?.length, task.criteria.length)
  assert.doesNotMatch(html, /checkbox|建议通过|没有价格/)
  assert.match(text, /检查项 go-vet 通过/)
  assert.match(text, /前置任务： T-91183 被依赖： 1 个任务在等它/)
  for (const id of ['T-91183', 'T-91119', 'T-91189']) {
    assert.equal(html.split('href="#/p/cadora/task/' + id + '"').length, 2)
  }
  assert.match(text, /折合费用 未计费/)
  assert.match(text, new RegExp(`推送状态 已推送 最新提交 ${task.commitSha.slice(0, 8)} 推送时间 未记录`))
  assert.match(html, new RegExp(`title="${task.commitSha}"`))
  assert.match(text, /执行时间线 执行 .* 验收 .* 合并 .* 展开日志/)
  const timeline = html.split('执行时间线')[1].split('检查项')[0]
  assert.deepEqual(timeline.match(/aria-expanded="true"/g), ['aria-expanded="true"'])
  assert.ok(timeline.includes((await api.runs(task.id))[0].summary))

  t.mock.method(api, 'task', async () => ({ ...task, commitSha: undefined, pushed: undefined, pushedAt: '未知',
    components: ['—'], areas: [], designReason: '未知', brief: '', summary: '  ' }))
  const empty = await renderTask(task)
  assert.doesNotMatch(empty, /最新提交|推送状态|推送时间|涉及组件|设计方案|未知/)
  t.mock.restoreAll()

  t.mock.method(api, 'task', async () => ({ ...task, criteria: [
    { id: 'C1', text: '未知' },
    { id: '', text: '检查跳过', status: 'pass' },
    { id: 'C3', text: '目标分支也失败', status: 'pass' },
    { id: 'C4', text: '缺少结论' },
    { id: 'C5', text: '验收失败', status: 'fail' },
  ] }))
  t.mock.method(api, 'verification', async () => ({ screenshots: [], checks: [
    { id: 'unknown', status: 'pass', criteria: ['C4', 'C5'] },
    { id: 'lint', criteria: ['C2', '未知'], status: 'skip' },
    { id: 'build', criteria: ['C3'], status: 'baseline_fail', summary: '构建失败' },
  ] }))
  const result = (await renderTask(task)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(result, /验收标准 \(4\) C2 检查跳过 验收通过 C3 目标分支也失败 验收通过 C4 缺少结论 待验证 C5 验收失败 未通过/)
  assert.match(result, /检查项 lint C2 待验证 build C3 未通过 .*构建失败/)
  assert.doesNotMatch(result, /未知|建议通过|\(Checks\)/)
  t.mock.restoreAll()
  const mixed = await renderTask({ id: 'T-91048', projectId: 'cadora' })
  assert.match(mixed.replace(/<[^>]+>/g, ''), /label-filterC1通过project-switchC2未通过/)
})

test('当子任务取消或完成时，被依赖计数应只包括仍在等待的任务', () => {
  const parent = { id: 'T-308' }
  const tasks = ['ready', 'canceled', 'done'].map((state, i) => ({
    id: 'T-' + (309 + i), parentId: parent.id, state, deps: [parent.id],
  }))
  assert.deepEqual(taskDependencies(parent, tasks).dependents, [tasks[0]])
  assert.deepEqual(taskDependencies(parent, tasks.slice(1)).dependents, [])
})
