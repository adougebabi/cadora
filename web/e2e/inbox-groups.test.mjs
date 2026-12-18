// cadora: T-565 C1 C2 C3 C4 C5 C6 C7 — source contract for the 公共收件箱 (built in T-564), independent of the demo data and server.
// Run: node --test web/e2e/inbox-groups.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../src/pages/inbox.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/pages/inbox.css', import.meta.url), 'utf8')
const queries = readFileSync(new URL('../src/lib/queries.ts', import.meta.url), 'utf8')
const http = readFileSync(new URL('../src/lib/http.ts', import.meta.url), 'utf8')
const mock = readFileSync(new URL('../src/mock/api.ts', import.meta.url), 'utf8')
const api = readFileSync(new URL('../../internal/api/api.go', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../../internal/store/schema_v69.sql', import.meta.url), 'utf8')

test('header: title, one-line description, and the mark-all-read action (PC and phone)', () => {
  assert.match(page, /<h1>公共收件箱<\/h1>/)
  assert.match(page, /desktop && <p>跨项目待你决策、验收与处理的事项<\/p>/)
  assert.match(page, /!desktop && \([\s\S]*?<ArrowLeft \/>/)
  assert.match(page, /\{desktop \? '全部标为已读' : '全部已读'\}/)
})

test('mark all read goes to the server, not only this browser', () => {
  assert.doesNotMatch(page, /cadora\.inbox\.read/)
  assert.match(page, /const markRead = useMarkInboxRead\(\)/)
  assert.match(page, /const isRead = \(item: InboxItem\) => !!item\.read/)
  assert.match(page, /markRead\.mutate\(ids/)
  assert.match(queries, /export function useMarkInboxRead\(\)[\s\S]*?api\.markInboxRead\(ids\)/)
  assert.match(http, /markInboxRead: \(ids: string\[\]\) => call\('POST', '\/inbox\/read', \{ ids \}\)/)
  assert.match(mock, /async markInboxRead\(ids: string\[\]\)/)
  assert.match(api, /"POST \/api\/v1\/inbox\/read"[\s\S]*?MarkInboxRead\(body\.IDs\)/)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS inbox_reads/)
})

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

test('semantic accent bar: amber pending, green merge, red exceptions; status pills carry text', () => {
  assert.match(page, /const tone = issue \? 'danger' : item\.kind === 'merge' \? 'success' : group && status \? 'warning' : 'neutral'/)
  assert.match(page, /data-tone=\{tone\}/)
  assert.match(styles, /\.inbox-card \{[^}]*border-inline-start: [^;]*var\(--inbox-status-accent\)[^}]*border-radius: var\(--ui-radius-card\)[^}]*background: var\(--ui-surface-2\)/)
  assert.match(styles, /\.inbox-card\[data-tone="warning"\] \{\s*--inbox-status-accent: var\(--ui-warning\)/)
  assert.match(styles, /\.inbox-card\[data-tone="success"\] \{\s*--inbox-status-accent: var\(--ui-success\)/)
  assert.match(styles, /\.inbox-card\[data-tone="danger"\] \{\s*--inbox-status-accent: var\(--ui-danger\)/)
  for (const label of ['原型待确认', '待合并', '待拍板', '提案待审', '额度受限', '重试上限', '已回退', '任务卡住']) {
    assert.ok(page.includes(`'${label}'`), label)
  }
})

test('groups hold only what the spec defines; offline nodes, budget and debt sit under 其他通知', () => {
  assert.match(page, /const decisionKinds = new Set<InboxKind>\(\['prototype', 'merge', 'decision', 'knowledge'\]\)/)
  assert.match(page, /const exceptionKinds = new Set<InboxKind>\(\['failure', 'quota'\]\)/)
  assert.match(page, /const notices = items\.filter\(item => !inboxGroup\(item\)\)/)
  assert.match(page, /filter === 'all' && notices\.length > 0 && \([\s\S]*?aria-label="其他通知"[\s\S]*?aria-expanded=\{noticesOpen\}/)
  assert.match(page, /useState\(false\)[\s\S]*?noticesOpen/)
  // The notices sit after both pending groups and before the handled history.
  assert.ok(page.indexOf('visibleGroups.map') < page.indexOf('aria-label="其他通知"'))
  assert.ok(page.indexOf('aria-label="其他通知"') < page.indexOf('filter === \'all\' && <HandledSection'))
})

test('exception cards offer 查看任务 plus one type action, never two solid buttons', () => {
  const card = page.slice(page.indexOf('function InboxCard'))
  assert.match(card, /issue && \(\(hasTaskLink && !inlineView\) \|\| \(!!item\.quotaTarget && affected\.length > 0\)\) \? '查看任务'/)
  // The quota card's expansion lists every task it holds up, each linked to its task page.
  assert.match(card, /affected\.map\(task => \(\s*<Link key=\{task\.id\} to="\/p\/\$pid\/task\/\$tid"/)
  // Only one primary per card: the quota reset or the item's primary action, never both.
  assert.match(card, /item\.quotaTarget \? \([\s\S]*?variant="primary"[\s\S]*?\) : showPrimary && primary && \([\s\S]*?variant="primary"/)
  assert.equal(card.match(/variant="primary"/g).length, 2)
  // The other operations (取消任务, 跳过这一步) are secondary, inside the expanded details.
  assert.match(card, /operations\.filter\(action => item\.quotaTarget \|\| action !== primary\)\.map\(action => \(\s*<Action key=\{action\.id\} size="compact" disabled/)
})

test('phone: touch targets at least 44px and the filter row scrolls without a scrollbar', () => {
  assert.match(styles, /@media \(max-width: 768px\), \(pointer: coarse\) \{\s*\.inbox-filters button \{\s*min-block-size: var\(--ui-control-h-touch\)/)
  assert.match(styles, /\.inbox-filters \{[^}]*scrollbar-width: none/)
})

test('missing fields never render placeholder copy', () => {
  assert.doesNotMatch(page, /未知/)
  assert.match(page, /projectName && <Badge/)
  assert.match(page, /status && <Badge/)
  assert.match(page, /summary && <p/)
})
