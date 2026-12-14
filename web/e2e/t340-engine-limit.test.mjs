// T-340 unit tests: board engine limit collection, trigger text, concise reason, and Beijing time formatting.
// Run from web/: node --test e2e/t340-engine-limit.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  blockedTaskList,
  blockedTasks,
  collectLimitedEngineImpacts,
  formatBeijingDateTime,
  formatLimitRecovery,
  formatLimitTriggerText,
  summarizeLimitReason,
} from '../src/lib/engine-impact.ts'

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

const space = (id, name, engines) => ({
  id,
  name,
  state: 'online',
  lastSeen: 1000,
  labels: [],
  slots: 3,
  slotsUsed: 1,
  cpu: '4 核',
  memory: '16 GB',
  workBytes: 0,
  repoBytes: 0,
  projects: ['cadora'],
  engines,
})

test('C2/C4: collects only limited engines with open blocked tasks and disappears when recovered', () => {
  const tasks = [
    task('T-334', 'parked', { quotaTarget: { spaceId: 'oracle-vps', name: 'Codex' } }),
    task('T-338', 'rework', { quotaTarget: { spaceId: 'oracle-vps', name: 'Codex' } }),
    task('T-339', 'done', { quotaTarget: { spaceId: 'oracle-vps', name: 'Codex' } }),
    task('T-340', 'canceled', { quotaTarget: { spaceId: 'oracle-vps', name: 'Codex' } }),
  ]
  const limitedSpaces = [
    space('oracle-vps', 'oracle-vps', [
      { name: 'Codex', state: 'limited', until: Date.UTC(2026, 11, 14, 10, 30) },
      { name: 'Claude Code', state: 'limited' }, // 0 blocked tasks -> excluded
    ]),
  ]

  const impacts = collectLimitedEngineImpacts(limitedSpaces, tasks)
  assert.equal(impacts.length, 1)
  assert.deepEqual(impacts[0].tasks.map(t => t.id), ['T-334', 'T-338'])
  assert.equal(blockedTasks(tasks, 'oracle-vps', { name: 'Codex' }), 2)
  assert.equal(formatLimitTriggerText(impacts), 'oracle-vps · Codex 受限，2 个任务无法派工')

  // Recovered engine -> empty impacts -> trigger disappears
  const recoveredSpaces = [
    space('oracle-vps', 'oracle-vps', [{ name: 'Codex', state: 'ok' }]),
  ]
  assert.deepEqual(collectLimitedEngineImpacts(recoveredSpaces, tasks), [])
  assert.equal(formatLimitTriggerText([]), '')
})

test('distinguishes API engine instances by instanceId and aggregates multi-engine trigger line', () => {
  const tasks = [
    task('T-1', 'parked', { quotaTarget: { spaceId: 'vps-a', name: 'API 引擎', instanceId: 'api:2' } }),
    task('T-2', 'parked', { quotaTarget: { spaceId: 'vps-a', name: 'API 引擎', instanceId: 'api:4' } }),
  ]
  const spaces = [
    space('vps-a', 'oracle-vps', [
      { instanceId: 'api:2', name: 'API 引擎', state: 'limited' },
      { instanceId: 'api:4', name: 'API 引擎', state: 'limited' },
    ]),
  ]

  assert.deepEqual(blockedTaskList(tasks, 'vps-a', { name: 'API 引擎', instanceId: 'api:2' }).map(t => t.id), ['T-1'])
  const impacts = collectLimitedEngineImpacts(spaces, tasks)
  assert.equal(impacts.length, 2)
  assert.equal(formatLimitTriggerText(impacts), 'oracle-vps · API 引擎 等 2 个引擎受限，2 个任务无法派工')
})

test('C3: formats recovery time in Beijing time (Asia/Shanghai) regardless of local timezone', () => {
  // 2026-12-14 10:30:00 UTC === 2026-12-14 18:30 Beijing time
  const resetUtc = Date.UTC(2026, 11, 14, 10, 30, 0)
  const nowUtc = Date.UTC(2026, 11, 14, 7, 30, 0)
  assert.equal(formatBeijingDateTime(resetUtc), '12月14日 18:30')

  // Midnight boundary check: 2026-12-14 16:05 UTC === 2026-12-15 00:05 Beijing time (must be 00:05, not 24:05)
  assert.equal(formatBeijingDateTime(Date.UTC(2026, 11, 14, 16, 5, 0)), '12月15日 00:05')

  const withReset = formatLimitRecovery({ name: 'Codex', state: 'limited', until: resetUtc, limitReset: true }, nowUtc)
  assert.equal(withReset.timeText, '预计 12月14日 18:30 恢复（北京时间）')
  assert.match(withReset.basisText, /Codex 限流重置窗口/)

  const unknown = formatLimitRecovery({ name: 'Codex', state: 'limited', until: 0 }, nowUtc)
  assert.equal(unknown.timeText, '恢复时间未知，等待自动探测')

  // 365-day manual-pause sentinel (invalid API key / balance) should not show a bogus next-year reset timestamp
  const manualPause = formatLimitRecovery(
    { name: 'API 引擎', state: 'limited', until: nowUtc + 365 * 24 * 60 * 60 * 1000, limitSource: 'api_balance' },
    nowUtc,
  )
  assert.equal(manualPause.timeText, '恢复时间未知，需手动处理')
})

test('C3: summarizes noisy backend limit reasons into one short plain-Chinese sentence', () => {
  assert.equal(
    summarizeLimitReason({
      name: 'Codex',
      state: 'limited',
      limitReason: '引擎报告窗口受限，账号未上报，5 小时窗口，剩余 0% / 上限 100%，详见 R-334 日志；本次暂停整个账号',
    }),
    '5 小时额度窗口已用尽（剩余 0% / 上限 100%），暂不接收新派工。',
  )

  assert.equal(
    summarizeLimitReason({
      name: 'Codex',
      state: 'limited',
      limitReason: '引擎报错匹配限额关键词，账号未上报，窗口未上报，剩余 未知 / 上限 未知，详见 R-99 日志；本次暂停整个账号',
    }),
    '当前额度已用尽，暂不接收新派工。',
  )

  assert.equal(
    summarizeLimitReason({
      name: 'Codex',
      state: 'limited',
      localPause: true,
      limitBotName: '码头',
      limitReason: '连续 2 次运行在 3 分钟内失败，均无提交。按本地规则暂停 1 小时，详见 R-88 日志。',
    }),
    '连续快速失败且无提交，已暂时暂停 码头 派工。',
  )

  assert.equal(
    summarizeLimitReason({
      name: 'Codex',
      state: 'limited',
      limitReason: 'window exhausted',
    }),
    '当前额度已用尽，暂不接收新派工。',
  )
})
