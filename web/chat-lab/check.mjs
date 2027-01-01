import test from 'node:test'
import assert from 'node:assert/strict'
import { tasks, messages } from '../src/mock/data.ts'
import { addQuotedReplies } from '../src/mock/quoted-replies.ts'
import { presets, settings } from './catalog.ts'
import { materialize } from './fixtures.ts'
import { summarize, processGroups } from '../src/components/chat/summary-rules.ts'
const now = 1798500000000
const db = { tasks, messages: addQuotedReplies(messages) }
const take = (scene, chat = 'group', seed = 810) =>
  materialize(db, settings(new URLSearchParams({ scene, chat, seed })), now)
test('群聊和 PM 的样本按时间排序、ID 唯一，不回写原始数据，覆盖九类消息', () => {
  const kinds = new Set()
  const snapshot = JSON.stringify(db)
  for (const [k, , , n] of presets)
    for (const channel of ['pm', 'group']) {
      const batch = take(k, channel)
      if (n) assert.equal(batch.messages.length, n, k)
      assert.equal(new Set(batch.messages.map((m) => m.id)).size, batch.messages.length, k)
      batch.messages.forEach((m, i) => {
        kinds.add(m.kind)
        assert.equal(m.conversationId, channel + ':cadora')
        if (i) assert.ok(batch.messages[i - 1].at <= m.at, k + ' 时间顺序')
      })
    }
  assert.deepEqual(
    [...kinds].sort(),
    'decision dispatch dispatch_batch event investigation progress prototype result text'.split(' '),
  )
  assert.equal(snapshot, JSON.stringify(db))
})
test('同一种子重放一致，压力样本跨日，不同种子能改变任务交错', () => {
  const data = take('stress')
  assert.deepEqual(data, take('stress'))
  assert.notDeepEqual(data, take('stress', 'group', 840))
  const past = take('history').messages
  assert.ok(past.at(-1).at - past[0].at > 86400000)
  for (const m of data.messages) if (m.taskId) assert.ok(data.tasks.some((t) => t.id === m.taskId))
})
test('任务状态变化保留先前事件和引用，不把两个任务折成一条', () => {
  const a = take('live'),
    b = take('closed')
  assert.deepEqual(a.messages, b.messages.slice(0, a.messages.length))
  const taskMap = (data) => new Map(data.tasks.map((t) => [t.id, t]))
  const events = a.messages.filter((m) => m.kind === 'event')
  const fold = (data, pinned = new Set(), filtered = false) =>
    processGroups(events, taskMap(data), pinned, filtered).filter((v) => v.fold && v.entries.length > 1)
  assert.equal(fold(a).length, 0)
  assert.equal(fold(b).length, 2)
  assert.equal(fold(b, new Set(), true).length, 0)
  assert.equal(fold(b, new Set([events[0].id])).length, 1)
  assert.ok(fold(b).every((g) => new Set(g.entries.map((m) => m.taskId)).size === 1))
})
test('简述保留明确问题，不直接使用技术日志或标准作为失败原因', () => {
  const items = take('logs').messages.filter((m) => m.acceptanceResult)
  assert.ok(items.length)
  for (const m of items) assert.doesNotMatch(summarize(m.acceptanceResult), /locator|\d+px|git |空列表/)
  assert.match(summarize(take('live').tasks[0].acceptanceResult), /空列表没有提示，失败记录缺少重试按钮/)
  assert.match(
    summarize({ state: 'failed', items: [{ description: '移除旧菜单', reason: '', passed: false }] }),
    /未提供明确原因/,
  )
})
test('完整样本中同一任务的多轮报告独立，且同时存在跨任务进展和正常等待', () => {
  const { messages, tasks } = take('field')
  const reports = messages.filter((m) => m.taskId === 'T-810' && m.acceptanceResult)
  assert.equal(reports.length, 3)
  assert.equal(new Set(reports.map((m) => m.acceptanceResult.runId)).size, 3)
  assert.equal(tasks.find((t) => t.id === 'T-846').queueWait, 'dependency')
  assert.ok(messages.some((m) => m.replyToMessageId && messages.find((x) => x.id === m.replyToMessageId)))
})

test('PM 阅读对照保留消息顺序和来源，只把短期重复提醒的处理入口移到最后一次', async () => {
  const { pmReadingMessages } = await import('../src/components/chat/pm-reading.ts')
  const { messages } = take('pm-reading', 'pm')
  const raw = structuredClone(messages)
  const next = pmReadingMessages(messages)
  assert.deepEqual(messages, raw)
  assert.deepEqual(
    next.map(({ id, author, at }) => [id, author, at]),
    raw.map(({ id, author, at }) => [id, author, at]),
  )
  assert.equal(next.filter((m) => m.level === 'abnormal').length, 2)
  assert.match(next.at(-1).statusSummary, /2 次/)
  const warning = messages.at(-1)
  assert.ok(next.some((m) => m.level === 'process' && m.detail?.includes(warning.text)))
  const recovered = { ...warning, id: 'recovered', level: 'milestone', author: 'system', text: '已恢复' }
  const repeat = { ...warning, id: 'repeat', at: warning.at + 1000 }
  const fresh = [warning, recovered, repeat]
  assert.deepEqual(pmReadingMessages(fresh), fresh)
  const group = [warning, repeat].map((m) => ({ ...m, conversationId: 'group:cadora' }))
  assert.deepEqual(pmReadingMessages(group), group)
  for (const change of [
    { author: 'system' },
    { anomaly: { title: '冲突', summary: '需要处理' } },
    { taskId: 'T-96485' },
    { text: '验收通过' },
    { detail: '出现新原因' },
    { at: warning.at + 16 * 60000 },
  ]) {
    const pair = [warning, { ...warning, ...change, id: 'different' }]
    assert.deepEqual(pmReadingMessages(pair), pair)
  }
})

test('阅读目标样本只对明确选项生成决策，私聊与群聊都能从简述回到对应任务', async () => {
  const { readingDrafts } = await import('./pm-density.ts')
  for (const channel of ['pm', 'group']) {
    const { messages, tasks } = take('pm-density', channel)
    const original = structuredClone(messages)
    const rendered = readingDrafts(messages)
    assert.deepEqual(messages, original)
    assert.deepEqual(take('pm-turns', channel).messages, rendered)
    const choices = rendered.filter((m) => m.kind === 'decision')
    assert.equal(choices.length, 1)
    assert.equal(choices[0].taskId, 'T-96105')
    assert.equal(choices[0].options.length, 3)
    assert.equal(choices[0].options.filter((o) => o.recommended).length, 1)
    assert.equal(choices[0].chosen, undefined)
    assert.ok(rendered.every((m) => m.conversationId === channel + ':cadora'))
    const text = rendered
      .filter((m) => m.kind === 'text')
      .map((m) => m.text)
      .join('\n')
    assert.match(text, /T-96104/)
    assert.doesNotMatch(text, /rendering chunks|regress-C1/)
    assert.match(tasks.find((t) => t.id === 'T-96105').brief, /rendering chunks/)
    assert.ok((text.match(/T-\d+/g) ?? []).every((id) => tasks.some((t) => t.id === id)))
  }
})
