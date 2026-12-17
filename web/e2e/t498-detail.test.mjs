import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const page = read('pages/task.tsx')
const task = name => read(`components/task/${name}.tsx`)
const pattern = name => read(`components/patterns/${name}`)

test('DetailCard delegates its heading and content to Card', () => {
  const detail = task('detail')
  const card = detail.slice(detail.indexOf('function DetailCard'), detail.indexOf('function Acceptance'))

  assert.match(card, /<Card as="section" width=\{width\} heading=\{<span role="heading" aria-level=\{2\}>\{title\}<\/span>\}>\s*\{children\}\s*<\/Card>/)
  assert.doesNotMatch(card, /rounded-2xl|border-border|<section/)
  assert.match(detail, /<ListRow as="li" key=\{c\.id\} leading=\{<strong[^>]*>\{c\.id\}/)
})

test('dependencies, runs and checks use shared rows without losing links or disclosures', () => {
  const dependencies = page.slice(page.indexOf('function Dependencies'), page.indexOf('function SubtaskSection'))
  const run = page.slice(page.indexOf('function RunRow'), page.indexOf('function RunUsageText'))
  const checks = page.slice(page.indexOf('function CheckRow'))

  assert.match(dependencies, /<DetailCard title="依赖关系">\s*<Inset>\s*\{!!deps\.length && <ListRow>/)
  assert.match(dependencies, /<ListRow data-dependent-section>[\s\S]*?tid: dependents\[0\]\.id/)
  assert.match(dependencies, /<ListRow\s+interactive\s+render=\{<Link to="\/p\/\$pid\/task\/\$tid" params=\{\{ pid, tid: task\.id \}\}/)
  assert.match(run, /<ListRow\s+interactive\s+render=\{<button type="button" onClick=\{\(\) => setExpanded\(!open\)\} aria-expanded=\{open\}/)
  assert.match(run, /<Badge tone=\{r\.state === 'running' \? 'running' : runTone\[r\.state\]\}/)
  assert.match(run, /\{showLog && \(\s*<Inset render=\{<pre aria-label=\{t\('run\.log'\)\}/)
  assert.match(checks, /<ListRow as="li">[\s\S]*?aria-expanded=\{open\}>[\s\S]*?\{open && \(\s*<Inset render=\{<pre \/>\}/)
  assert.doesNotMatch(run + checks, /<Pill\b|<pre[^\n]*bg-muted|<button[^\n]*min-h-/)
})

test('design confirmation and merge keep their actions in shared action rows', () => {
  const footer = page.match(/<DialogFooter>([\s\S]*?)<\/DialogFooter>/)?.[1] ?? ''

  assert.match(footer, /<ActionRow\s+others=\{\[\{\s*children: t\('task\.design\.keepWaiting'\),\s*disabled: act\.isPending,\s*onClick: \(\) => setConfirming\(false\)/)
  assert.match(footer, /primary=\{\{ children: t\('task\.design\.skip'\), busy: act\.isPending, onClick: run \}\}/)
  assert.doesNotMatch(footer, /<Button\b/)
  assert.match(page, /task\.state === 'awaiting_merge' && \(\s*<ActionRow[\s\S]*?action: 'back'[\s\S]*?primary=\{\{[\s\S]*?action: 'merge'/)
})

test('plan blocks use a single Inset surface and keep deep links and focus targets', () => {
  const plan = read('components/plan/plan-section.tsx')
  const block = plan.slice(plan.indexOf('function Block'), plan.indexOf('const levelTone'))

  assert.match(block, /<Inset[^>]*>\s*<Text kind="meta" render=\{<h3 \/>\}>\{title\}<\/Text>\s*\{children\}\s*<\/Inset>/)
  assert.match(plan, /<Card as="section" width="wide" heading=\{heading\} id="technical-plan">/)
  assert.match(plan, /<ListRow as="li" key=\{x\.title\}>/)
  assert.match(plan, /<Control kind="textarea" id="plan-feedback"/)
  assert.match(plan, /primary=\{\{ id: 'plan-approve'[^\n]+onClick: approve/)
  assert.match(plan, /if \(hash === 'plan-feedback'\) target\?\.focus/)
  assert.doesNotMatch(plan, /bg-muted\/50|rounded-2xl|<Section\b|<Button\b/)
})

test('read-only labels use Badge and editable tags forward pending state and the original focus refs', () => {
  const labels = task('labels')
  const readOnly = labels.slice(labels.indexOf('function CardLabels'), labels.indexOf('function TaskLabels'))
  const editor = labels.slice(labels.indexOf('function TaskLabels'))
  const tag = pattern('labels.tsx')

  assert.match(readOnly, /visible\.map\(\(label\) => \(\s*<Badge key=\{label\} tone="neutral"/)
  assert.match(readOnly, /remaining > 0 && \(\s*<Badge tone="neutral"[\s\S]*?\+\{remaining\}/)
  assert.doesNotMatch(readOnly, /<(?:Pill|Tag|Action|button)\b/)
  assert.match(editor, /<Tag\s+label=\{label\}\s+removeLabel=\{t\('labels\.remove', \{ label \}\)\}\s+removeDisabled=\{save\.isPending\}/)
  assert.match(editor, /removeRef=\{\(button\) => \{\s*if \(button\) removeRefs\.current\.set\(label, button\)\s*else removeRefs\.current\.delete\(label\)/)
  assert.match(editor, /onRemove=\{\(\) => removeLabel\(label, index\)\}/)
  assert.match(tag, /<Action\s+ref=\{removeRef\}[\s\S]*?aria-label=\{removeLabel\}\s+onClick=\{onRemove\}\s+disabled=\{removeDisabled\}/)
  assert.match(editor, /const neighbor = current\[index \+ 1\] \?\? current\[index - 1\]\s*const nextFocus = removeRefs\.current\.get\(neighbor\) \?\? inputRef\.current\s*nextFocus\?\.focus\(\)/)
  assert.match(editor, /onClick: \(\) => endEdit\(false\)/)
  assert.match(editor, /onSuccess: \(\) => endEdit\(true\)/)
  assert.match(editor, /requestAnimationFrame\(\(\) => editRef\.current\?\.focus\(\)\)/)
  assert.doesNotMatch(editor, /<Pill\b|<Button\b/)
})

test('new task form and responsive task title operations reuse common controls', () => {
  const form = task('new-task')
  const header = task('header')
  const drawer = task('drawer')

  assert.match(form, /<Field id="task-title" label=\{t\('group\.taskTitle'\)\}>\s*<Control kind="input" required maxLength=\{120\} value=\{title\}/)
  assert.match(form, /<Field id="task-brief" label=\{t\('group\.taskBrief'\)\} hint=\{t\('group\.taskBriefHint'\)\}>\s*<Control kind="textarea" rows=\{4\} value=\{brief\}/)
  assert.match(form, /<Chip key=\{b\.id\} pressed=\{chosen === b\.id\} onPressedChange=\{\(\) => setBot\(b\.id\)\}/)
  assert.match(form, /<Action type="submit" variant="primary" disabled=\{!title\.trim\(\)\} busy=\{create\.isPending\}/)
  assert.doesNotMatch(form, /<(?:Button|button|input|textarea|label)\b/)
  assert.match(header, /<DesktopPageHeader[\s\S]*?actions=\{actions\}[\s\S]*?<MobilePageHeader[\s\S]*?\{actions\}/)
  assert.match(header, /trigger=\{<Action>查看 Trace 日志<\/Action>\}/)
  assert.match(header, /!desktop && !done && \(\s*<TaskDrawer trigger=\{<Action>更多<\/Action>\}/)
  assert.match(header, /<h1 className="truncate [^"]*" title=\{task\.title\}>\{task\.title\}/)
  assert.match(drawer, /<DrawerClose render=\{<Action variant="ghost" iconOnly aria-label="关闭" \/>\}>/)
  assert.doesNotMatch(header + drawer, /<Button\b|size="icon-touch"/)
})

test('prototype keeps navigation, all three segments, and review controls reachable', () => {
  const preview = task('prototype')

  assert.match(preview, /<Segmented as="radio" label=\{t\('proto\.width'\)\} value=\{width\} onChange=\{setWidth\} options=\{previewWidths\}/)
  assert.match(preview, /<Segmented\s+as="tabs"\s+label="原型版本"\s+value=\{selectedVersion\}\s+onChange=\{setVersion\}/)
  assert.match(preview, /<Segmented\s+as="tabs"\s+label=\{t\('design\.previewPage'\)\}\s+value=\{path\}\s+onChange=\{setPage\}/)
  assert.match(preview, /<Action nativeButton=\{false\} render=\{<a href=\{[^\n]+target="_blank"/)
  assert.match(preview, /<Frame key=\{site\} src=\{site\} width=\{width\}/)
  assert.match(preview, /<ActionRow\s+others=\{\[\{ children: t\('proto\.changes'\), disabled: action\.isPending, onClick: \(\) => setOpen\(true\)/)
  assert.match(preview, /primary=\{\{\s*children: t\('design\.approve'\),\s*busy: action\.isPending,\s*onClick: \(\) => action\.mutate\(\{ taskId, action: 'approve' \}/)
  assert.doesNotMatch(preview, /<(?:Tabs|TabsList|TabsTrigger|Button)\b/)
})

test('shared surfaces, focus and touch targets use the UI tokens', () => {
  const touch = /@media \(max-width: 768px\), \(pointer: coarse\) \{[\s\S]*?var\(--ui-control-h-touch\)/

  assert.match(pattern('card.css'), /\[data-pattern-card\] \{[^}]*border-radius: var\(--ui-radius-card\);[^}]*background: var\(--ui-surface-2\);/)
  assert.match(pattern('card.css'), /\[data-pattern-inset\] \{[^}]*padding: var\(--ui-space-12\);[^}]*background: var\(--ui-surface-3\);/)
  assert.match(pattern('labels.css'), /\[data-pattern-tag\] \{[^}]*border-radius: var\(--ui-radius-pill\);/)
  for (const styles of ['action.css', 'list-row.css', 'field.css']) {
    assert.match(pattern(styles), touch)
    assert.match(pattern(styles), /:focus-visible[^{}]*\{[^}]*var\(--ui-focus-width\)/)
  }
})
