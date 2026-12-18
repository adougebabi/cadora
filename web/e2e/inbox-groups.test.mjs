// Cadora T-564 C2–C6 — source contract, independent of the demo data and server.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../src/pages/inbox.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/pages/inbox.css', import.meta.url), 'utf8')

test('three filters count fetched items and highlight the selected filter', () => {
  assert.match(page, /const items = inbox\.data \?\? \[\]/)
  assert.match(page, /id: 'all', label: '全部', count: items\.length \+ history\.length/)
  assert.match(page, /id: 'decisions', label: '需你拍板', count: decisions\.length/)
  assert.match(page, /id: 'exceptions', label: '异常与卡住', count: exceptions\.length/)
  assert.match(page, /aria-pressed=\{filter === id\}[\s\S]*?\{label\} <span>\(\{count\}\)<\/span>/)
  assert.match(styles, /\.inbox-filters \{[^}]*overflow-x: auto/)
  assert.match(styles, /\.inbox-filters button\[aria-pressed="true"\] \{[^}]*border-block-end-color: var\(--ui-primary-ink\)/)
})

test('pending groups use the same arrays as their filters and handled items follow them', () => {
  assert.match(page, /decisions = items\.filter\(item => inboxGroup\(item\) === 'decisions'\)/)
  assert.match(page, /exceptions = items\.filter\(item => inboxGroup\(item\) === 'exceptions'\)/)
  assert.match(page, /title: '需你拍板 \/ 确认', items: decisions/)
  assert.match(page, /title: '异常与卡住', items: exceptions/)
  assert.match(page, /\{group\.title\} <span>\(\{group\.items\.length\}\)<\/span>/)
  assert.match(page, /visibleGroups\.map[\s\S]*group\.items\.map[\s\S]*filter === 'all' && <HandledSection/)
  assert.match(page, /history = handled\.filter\(entry => !liveIds\.has\(entry\.item\.id\)\)/)
})

test('card renders project, status, relative time, task title, summary and actions in order', () => {
  const card = page.slice(page.indexOf('function InboxCard'))
  assert.match(card, /projectName = projects\.data\?\.find\(project => project\.id === projectId\)\?\.name/)
  assert.match(card, /projectName && <Badge[^>]*className="inbox-project"[^>]*><span>\{projectName\}/)
  assert.match(card, /status && <Badge[^>]*className="inbox-status"[^>]*>\{status\}/)
  assert.match(card, /validTime\(item\.at\) && <TimeAgo at=\{item\.at\}/)
  assert.match(card, /const title = item\.taskId[^\n]*\$\{item\.taskId\} \$\{displayTitle/)
  assert.match(card, /className="inbox-card-meta"[\s\S]*<h3 className="inbox-card-title"[\s\S]*summary && <p className="inbox-card-summary"[^>]*>\{summary\}[\s\S]*className="inbox-card-actions"/)
  assert.match(card, /<Action size="compact"[\s\S]*?\{viewLabel\}\s*<\/Action>/)
  assert.match(card, /<Action size="compact" variant="primary"[\s\S]*?\{primaryLabel\}<\/Action>/)
  for (const label of ['查看原型', '查看详情', '确认通过', '确认并合并', '查看任务', '再给 2 次机会']) {
    assert.ok(card.includes(label), label)
  }
})

test('missing fields never render placeholder copy', () => {
  assert.doesNotMatch(page, /未知/)
})
