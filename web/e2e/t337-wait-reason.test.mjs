// T-337 unit tests: concise stuck/wait reasons, Beijing time conversion, and raw detail folding.
// Run from web/: node --test e2e/t337-wait-reason.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatBeijingDateTime,
  formatBeijingTime,
  formatChatStatusText,
  isRawDiagnosticReason,
  isVerboseDetail,
  replaceUtcWithBeijing,
  shortWaitReason,
} from '../src/lib/wait-reason.ts'
import { blockedReason, cardQueueText } from '../src/lib/queue.ts'

const SCREENSHOT_RAW_REASON =
  'Codex 引擎报错匹配限额关键词，账号未上报，窗口未上报，剩余 未知 / 上限 未知，详见 R-1381 日志，无有效重置时间，按本地规则等待 1 小时；只暂停 设计-1，同引擎其他 bot 照常派工，没有明确恢复时间，等额度恢复，12-14 06:57 UTC 后重试；每 1 分钟自动探测一次，下次 06:07，06:06 探测仍受限（Your workspace is out of credits. Ask your workspace owner to refill in order to...），已开工，额度恢复后由 设计-1 接着做'

test('C1/C3: condenses raw Codex quota + probe log into one Beijing-time sentence', () => {
  const got = shortWaitReason(SCREENSHOT_RAW_REASON, {
    queueWait: 'quota',
    quotaTarget: { spaceId: 'sp-1', name: 'Codex' },
  })
  assert.equal(got, 'Codex 额度用完 · 预计 14:57 恢复')
  assert.doesNotMatch(got, /R-\d+|UTC|探测|06:07|06:06|credits|workspace|账号未上报/)
})

test('C1/C3: handles Beijing-formatted backend quota reason and omits probe timestamps', () => {
  const backendReason =
    'Codex 引擎报错匹配限额关键词，账号未上报，窗口未上报，剩余 未知 / 上限 未知，详见 R-1381 日志，无有效重置时间，按本地规则等待 1 小时；只暂停 设计-1，同引擎其他 bot 照常派工，没有明确恢复时间，等额度恢复，12-14 14:57 后重试；每 1 分钟自动探测一次，下次 14:07，14:06 探测仍受限（Your workspace is out of credits）'
  assert.equal(
    blockedReason({ state: 'parked', queueWait: 'quota', parkedReason: backendReason }),
    'Codex 额度用完 · 预计 14:57 恢复',
  )
})

test('C1: formats dependency waits as concise "等待 T-xxx 完成"', () => {
  assert.equal(
    cardQueueText({ queueWait: 'dependency', waiting: '依赖 T-329，完成后自动重试' }),
    '等待 T-329 完成',
  )
  assert.equal(
    cardQueueText({ queueWait: 'dependency', waiting: '依赖 T-329 → T-328，完成后自动重试' }),
    '等待 T-329 完成',
  )
  assert.equal(
    cardQueueText({ queueWait: 'dependency', waiting: '依赖 T-329、T-330，完成后自动重试' }),
    '等待 T-329、T-330 完成',
  )
  assert.equal(
    cardQueueText({ queueWait: 'dependency', waiting: '依赖 T-1 → T-2 → T-1（循环），需先解除循环依赖' }),
    '依赖循环（T-1）· 需先解除',
  )
})

test('C1: handles rate limit, auth, local pause, budget, slots, and transient retry cleanly', () => {
  assert.equal(
    shortWaitReason('vps-a · Claude Code 引擎返回 429 限流，详见 R-12 日志，预计 12-14 12:20 UTC 重置后重试', { queueWait: 'quota' }),
    'Claude Code 触发限流 · 预计 20:20 恢复',
  )
  assert.equal(
    shortWaitReason('Codex 引擎鉴权失败，请检查登录状态或密钥，详见 R-15 日志', { queueWait: 'quota' }),
    'Codex 鉴权失败 · 需检查登录或密钥',
  )
  assert.equal(
    shortWaitReason('Codex 本地暂停，连续 2 次很快就失败（不足 3 分钟且无提交），详见 R-20 日志，12-14 15:30 后重试', {
      queueWait: 'quota',
      quotaTarget: { spaceId: 'sp-1', name: 'Codex', localPause: true },
    }),
    'Codex 已本地暂停 · 预计 15:30 恢复',
  )
  assert.equal(
    shortWaitReason('今天的预算 $10.00 已用完（已花 $10.20），明天自动恢复；也可以在项目设置里调高', { queueWait: 'quota' }),
    '今日预算已用完 · 明日恢复',
  )
  assert.equal(
    shortWaitReason('网络或 DNS 临时错误（不计失败、不换 bot），等待 60 秒，将于 12-14 15:01:05 后由原 bot 自动重试'),
    '网络临时错误 · 预计 15:01 重试',
  )
  assert.equal(
    shortWaitReason('槽位已满（1/1），等 T-100 运行结束释放槽位'),
    '等待 T-100 释放槽位',
  )
})

test('C3: converts UTC timestamps to Beijing time (including midnight rollover) with no UTC label', () => {
  assert.equal(replaceUtcWithBeijing('12-14 06:57 UTC 后重试'), '12-14 14:57 后重试')
  assert.equal(
    replaceUtcWithBeijing('12-14 06:57 UTC 后重试；每 1 分钟自动探测一次，下次 06:07，06:06 探测仍受限'),
    '12-14 14:57 后重试；每 1 分钟自动探测一次，下次 14:07，14:06 探测仍受限',
  )
  assert.equal(replaceUtcWithBeijing('12-14 20:30 UTC 重置'), '12-15 04:30 重置')
  assert.equal(replaceUtcWithBeijing('2026-12-14T16:00:00Z'), '12-15 00:00')
  assert.equal(formatBeijingTime(Date.UTC(2026, 11, 14, 6, 57)), '14:57')
  assert.equal(formatBeijingTime(Date.UTC(2026, 11, 14, 16, 0)), '00:00')
  assert.equal(formatBeijingDateTime(Date.UTC(2026, 11, 14, 20, 30)), '12/15 04:30')
})

test('C2: chat status formatter converts UTC, condenses raw log dumps, and leaves normal chat intact', () => {
  assert.equal(
    formatChatStatusText('T-293 卡住了，vps-a 上的 Codex 额度用尽，我等 12-14 06:57 UTC 重置后再试'),
    'T-293 卡住了，vps-a 上的 Codex 额度用尽，我等 12-14 14:57 重置后再试',
  )
  assert.equal(
    formatChatStatusText('T-293：' + SCREENSHOT_RAW_REASON),
    'T-293：Codex 额度用完 · 预计 14:57 恢复',
  )
  const normal = '我已经完成了 T-337 的前端改动，@验收-1 可以开始验收。'
  assert.equal(formatChatStatusText(normal), normal)
  assert.equal(isRawDiagnosticReason(SCREENSHOT_RAW_REASON), true)
  assert.equal(isVerboseDetail('判定依据：' + SCREENSHOT_RAW_REASON), true)
  assert.equal(isVerboseDetail('5 个文件 · abc1234'), false)
})
