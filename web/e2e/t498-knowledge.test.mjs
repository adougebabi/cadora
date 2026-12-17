import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const knowledge = read('pages/knowledge.tsx')
const library = read('components/knowledge/library.tsx')
const groups = read('components/knowledge/rule-groups.tsx')
const home = read('pages/home.tsx')

test('C1: proposal and history use shared cards, content, actions, and list rows', () => {
  const proposal = knowledge.slice(knowledge.indexOf('function ProposalCard'), knowledge.indexOf('function HistoryList'))
  const history = knowledge.slice(knowledge.indexOf('function HistoryList'), knowledge.indexOf('const writeKinds'))

  assert.match(proposal, /<Card as="article" id=\{p\.id\} tabIndex=\{-1\} actions=\{actions\}/)
  assert.match(proposal, /<Inset id=\{expandedId\}[^\n]+\s+<RuleText text=\{p\.content\.replace/)
  assert.match(proposal, /<Action variant="ghost" aria-expanded=\{expanded\} aria-controls=\{expandedId\}/)
  assert.match(proposal, /<ActionRow\s+others=\{\[\{[^\n]+busy: reviewing === 'reject', onClick: \(\) => act\('reject'\)/)
  assert.match(proposal, /primary=\{\{[^\n]+busy: reviewing === 'approve', onClick: \(\) => act\('approve'\)/)
  assert.match(history, /<Card as="section" width="wide">[\s\S]*?<ul[^>]*>[\s\S]*?<ListRow as="li" key=\{p\.id\} id=\{p\.id\} tabIndex=\{-1\}/)
  assert.match(history, /actions=\{<TaskLink id=\{p\.originTaskId \|\| p\.taskId\}\/>\}/)
  assert.doesNotMatch(proposal + history, /<article\b|<li\b|bg-muted\/65|\bframe\b/)
})

test('C1: ordered tabs and write-sheet fields use shared patterns', () => {
  const sheet = knowledge.slice(knowledge.indexOf('function WriteSheet'), knowledge.indexOf('function Memories'))

  assert.match(knowledge, /import \{[^\n]*\bCard\b[^\n]*\bField\b[^\n]*\bSegmented\b[^\n]*\} from '@\/components\/patterns'/)
  assert.match(knowledge, /\['overview','待审提案',Download\],\['library','生效知识库',Layers\],\['history','变更历史',History\]/)
  assert.match(knowledge, /<Segmented<Tab> as="tabs" label="项目知识" value=\{tab\} onChange=\{change\}\s+options=\{tabs\.map/)
  assert.match(knowledge, /'aria-controls': `\$\{tabsId\}-panel-\$\{key\}`/)
  assert.match(knowledge, /role="tabpanel" id=\{`\$\{tabsId\}-panel-\$\{key\}`\}\s+aria-labelledby=\{`\$\{tabsId\}-tab-\$\{key\}`\} hidden=\{tab !== key\}/)
  assert.match(knowledge, /toolbar && createPortal\(<\>[\s\S]*?aria-label="新增规则"[^\n]+\n\s*<\/>[,]toolbar\)/)
  assert.match(sheet, /<Segmented<KnowledgeGroup> label="类型" value=\{kind\} onChange=\{setKind\} options=\{writeKinds\}/)
  assert.match(sheet, /<Field id="kn-name" label="文件名" error=\{name && !slugOk \? [^\n]+\s+<Control kind="input" value=\{name\}/)
  assert.match(sheet, /<Field id="kn-title" label="标题">\s*<Control kind="input" value=\{title\}/)
  assert.match(sheet, /<Field id="kn-body" label="内容">\s*<Control kind="textarea" rows=\{5\} value=\{body\}/)
  assert.match(sheet, /<ActionRow primary=\{\{ type: 'submit', busy: write\.isPending, disabled: !canSubmit,/)
  assert.doesNotMatch(knowledge, /<(?:TabsList|TabsTrigger|TabsContent|Input|textarea|label)\b/)
})

test('C1: library chips, collapsible rule rows, and reset preserve the selection handlers', () => {
  assert.match(library, /<Segmented label="知识库视图" value=\{pane\} options=\{panes\} onChange=\{next => select\(\{\.\.\.selection,pane:next\}\)\}/)
  for (const state of ['!group', 'key===group && !section', 'key===group && section===s', "group==='archive'"]) {
    assert.ok(library.includes(`pressed={${state}} onPressedChange={() => select(`), state)
  }
  assert.match(library, /types\.map\(t => <Chip key=\{t\} pressed=\{type===t\} onPressedChange=\{\(\) => select\(\{\.\.\.selection,type:t,id:undefined\}\)\}/)
  assert.match(groups, /<ListRow interactive [^\n]+ render=\{<button type="button"\s+aria-expanded=\{wide \? open : undefined\} aria-controls=\{wide \? listId : undefined\}\s+onClick=\{\(\) => wide \? setExpanded/)
  assert.match(groups, /<ul id=\{listId\}[^>]+>\s*\{\(open \? items : items\.slice\(0, previewLimit\)\)\.map/)
  assert.match(groups, /<ListRow interactive [^\n]+aria-current=\{selectedId === d\.id \|\| undefined\}\s+onClick=\{\(\) => openRule\(d\)\}/)
  assert.match(library, /search\.trim\(\) \|\| type !== '全部'\s+\? <EmptyState scope="section" reason="filtered" title="没有匹配的规则"\s+action=\{\{ onClick: resetFilters,/)
  assert.match(knowledge, /function resetFilters\(\) \{\s*setSearch\(''\)\s*select\(\{\.\.\.selection,type:'全部',pane:'list'\}\)\s*searchInput\.current\?\.focus\(\)/)
  assert.match(knowledge, /<Library [^\n]+\s+resetFilters=\{resetFilters\}/)
  assert.doesNotMatch(library + groups, /<button\s+className=|没有匹配的规则，请调整关键词或筛选条件|\bframe\b|rounded-full border px-1\.5/)
})

test('C1: workbench rows keep their links and filtered empty state clears the search', () => {
  assert.match(home, /<ListRow interactive [^\n]+ render=\{<button type="button"\s+aria-expanded=\{open\}[^\n]+onClick=\{\(\) => toggle\(pid\)\}/)
  assert.match(home, /const link = kind === 'pm'\s+\? <Link to="\/p\/\$pid\/pm" params=\{\{ pid \}\} \/>\s+: <Link to="\/p\/\$pid\/group" params=\{\{ pid \}\} search=\{\{\}\} \/>/)
  assert.match(home, /<ListRow interactive render=\{link\} data-testid="workbench-row" leading=\{avatar\}/)
  assert.match(home, /!!groups\.length && !projects\.length && <EmptyState scope="section" reason="filtered" title="没有匹配的项目或消息"\s+action=\{\{ onClick: \(\) => \{ setQuery\(''\); searchInput\.current\?\.focus\(\) \}, children: '清除搜索' \}\}/)
  assert.doesNotMatch(home, /<EmptyState title=|换个关键词试试|min-h-\[76px\]|function Row\(/)
})

test('C1: the migrated patterns share tokens and coarse-pointer target sizes', () => {
  const card = read('components/patterns/card.css')
  const field = read('components/patterns/field.css')
  const row = read('components/patterns/list-row.css')
  const action = read('components/patterns/action.css')

  assert.match(card, /\[data-pattern-card\] \{[^}]*padding: var\(--ui-space-card\);[^}]*background: var\(--ui-surface-2\);/)
  assert.match(card, /\[data-pattern-inset\] \{[^}]*padding: var\(--ui-space-12\);[^}]*background: var\(--ui-surface-3\);/)
  assert.match(field, /@media \(max-width: 768px\), \(pointer: coarse\) \{[^}]*\[data-pattern-segmented\] \{\s*--field-control-height: var\(--ui-control-h-touch\)/)
  assert.match(row, /@media \(max-width: 768px\), \(pointer: coarse\) \{\s*:is\(a, button\)\[data-pattern-list-row\]\[data-interactive\] \{\s*min-block-size: var\(--ui-control-h-touch\)/)
  assert.match(action, /\[data-pattern-action\]\[data-pattern-label\] \{[^}]*border-radius: var\(--ui-radius-pill\)/)
})
