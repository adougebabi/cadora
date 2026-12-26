import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const space = read('pages/space.tsx')
const login = read('pages/login.tsx')
const project = read('pages/new-project.tsx')
const setup = read('pages/setup.tsx')
const resources = read('components/space/resources.tsx')
const docs = read('components/setup/docs-card.tsx')

function component(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `Missing ${name}`)
  const end = source.indexOf('\n}\n', start)
  assert.ok(end >= 0, `Missing closing brace for ${name}`)
  return source.slice(start, end)
}

test('SpaceCard shares the same card and status markup on desktop and mobile', () => {
  const card = component(space, 'SpaceCard')
  assert.match(space, /<PageTopBar\s+desktop=\{desktop\}[\s\S]*?<QueryView\s+query=\{spaces\}\s+loading=\{<SpaceUsagePlaceholder \/>\}/)
  // Cadora Iris: the list shows one row per space; the full card opens in the side sheet.
  assert.match(space, /list\.map\(\(s, index\) => \([\s\S]*?<DirectoryRow icon=\{<Server[\s\S]*?\/>\} title=\{s\.name\}[\s\S]*?setSheet\(\{ kind: 'space', id: s\.id \}\)/)
  assert.match(space, /<SideSheet[\s\S]*?<SpaceCard space=\{sheetSpace\} projects=\{projects\.data\} currentProject=\{currentProject\} bots=\{bots\.data\} botsError=\{bots\.isError\} buttonPreview=\{false\} \/>/)
  assert.match(card, /<Card\s+width="wide"\s+heading=\{<span[^>]*>\{space\.name\}<\/span>\}/)
  assert.match(card, /<Badge tone=\{tone\} dot>\{t\(`spaceState\.\$\{space\.state\}`\)\}/)
  assert.match(card, /grid-cols-1[^"]*grid-cols-2[\s\S]*?<SpaceEngineBindings[\s\S]*?<SpaceResources/)
  assert.match(card, /space\.state === 'online' && <SlotList space=\{space\} projects=\{projects\} currentProject=\{currentProject\} \/>/)
  assert.match(card, /<SpaceResources space=\{space\} \/>[\s\S]*?<SlotsEditor space=\{space\} \/>[\s\S]*?<RemoveSpace space=\{space\} \/>/)
  assert.doesNotMatch(card, /<details|<article\b|bg-card|<Pill\b/)
})

test('SlotList keeps task links and distinguishes active, stalled and free slots with shared rows', () => {
  const slots = component(space, 'SlotList')
  assert.match(slots, /<ListRow\s+interactive=\{!!pid\}\s+render=\{pid \? <Link to="\/p\/\$pid\/task\/\$tid" params=\{\{ pid, tid: r\.taskId \}\} \/> : undefined\}/)
  assert.match(slots, /actions=\{<Badge tone=\{r\.stalled \? 'warning' : 'running'\}>/)
  assert.match(slots, /free != null && free > 0 && \(\s*<ListRow as="li" meta=\{<Badge tone="neutral">\{free === 1 \? t\('spaces\.slotFree'\) : t\('spaces\.slotsFree', \{ count: free \}\)\}/)
  assert.doesNotMatch(slots, /task-card|min-h-11|rounded-xl/)
})

test('SlotsEditor uses ghost actions for adjustments, Field for validation and ActionRow for save and cancel', () => {
  const editor = component(space, 'SlotsEditor')
  assert.match(editor, /<Action ref=\{editButton\} variant="ghost" size="compact" onClick=\{\(\) => setValue\(String\(space\.slots\)\)\}>/)
  assert.match(editor, /<Action variant="ghost" size="compact" onClick=\{\(\) => setValue\(String\(recommended\)\)\}>/)
  assert.match(editor, /<Field\s+id=\{`slots-\$\{space\.id\}`\}[\s\S]*?hint=\{t\('spaces\.slotsHint',[\s\S]*?error=\{problem \|\| undefined\}/)
  assert.match(editor, /<Control\s+kind="input"\s+type="number"\s+inputMode="numeric"\s+min=\{1\}\s+max=\{maxSlots\}\s+step=\{1\}\s+autoFocus/)
  assert.match(editor, /if \(problem \|\| setSlots\.isPending\) return\s+setSlots\.mutate\(\s*\{ id: space\.id, slots: Number\(value\) \}/)
  assert.match(editor, /<ActionRow\s+primary=\{\{ type: 'submit', disabled: !!problem, busy: setSlots\.isPending, children: t\('spaces\.slotsSave'\) \}\}\s+others=\{\[\{ variant: 'ghost', size: 'responsive', onClick: closeEditor, children: t\('spaces\.keep'\) \}\]\}/)
  assert.match(editor, /editButton\.current\?\.focus\(\{ preventScroll: true \}\)/)
  const field = read('components/patterns/field.tsx')
  assert.match(field, /<Label htmlFor=\{id\}>\{label\}<\/Label>/)
  assert.match(field, /\[children\.props\['aria-describedby'\], hintId, errorId\]/)
  assert.match(field, /cloneElement\(children, \{\s*id,\s*'aria-invalid': errorId \? true : children\.props\['aria-invalid'\],\s*'aria-describedby': descriptions/)
  assert.match(field, /<div id=\{errorId\} data-pattern-field-error="" role="alert">\{error\}<\/div>/)
  assert.doesNotMatch(editor, /<(?:input|Button|button|label)\b/)
})

test('RemoveSpace keeps cancel and delete focus anchors and uses the danger slot', () => {
  const remove = component(space, 'RemoveSpace')
  assert.match(remove, /<Action data-remove-space autoFocus=\{step === 'cancelled'\} variant="destructive"/)
  assert.match(remove, /role="group"\s+aria-labelledby=\{`remove-title-\$\{space\.id\}`\}\s+aria-describedby=\{`remove-hint-\$\{space\.id\}`\}/)
  assert.match(remove, /e\.key === 'Escape' && !remove\.isPending\) setStep\('cancelled'\)/)
  assert.match(remove, /<ActionRow\s+align="start"\s+others=\{\[\{\s*autoFocus: true, variant: 'ghost', disabled: remove\.isPending,[\s\S]*?danger=\{\{\s*busy: remove\.isPending,\s*onClick: \(\) => remove\.mutate\(space\.id,/)
  assert.match(space, /querySelectorAll<HTMLButtonElement>\('\[data-remove-space\]'\)[\s\S]*?buttons\[Math\.min\(previous\.index, buttons\.length - 1\)\] \?\? document\.getElementById\('join-space'\)[\s\S]*?next\?\.focus\(\{ preventScroll: true \}\)/)
  assert.doesNotMatch(remove, /<Button\b|bg-card/)
})

test('The footer opens the existing join section and JoinCommand supports the page empty state', () => {
  const join = component(space, 'JoinCommand')
  assert.match(space, /<aside[\s\S]*?统计磁盘资源与工作目录用量[\s\S]*?getElementById\('join-space-section'\)\?\.focus\(\)/)
  assert.match(space, /empty=\{<JoinCommand empty \/>\}/)
  assert.match(space, /<Card as="section" width="wide" heading=\{t\('spaces\.join'\)\} id="join-space-section" tabIndex=\{-1\}>\s*<JoinCommand \/>/)
  assert.match(join, /id: 'join-space',\s*variant: 'primary' as const,\s*busy: invite\.isPending,\s*onClick: \(\) => invite\.mutate\(\)/)
  assert.match(join, /<EmptyState scope="page" reason="new" title=\{t\('spaces\.empty'\)\} detail=\{t\('spaces\.emptyDetail'\)\} action=\{cmd \? undefined : generate\}/)
  assert.match(join, /!empty && <Action \{\.\.\.generate\} \/>/)
  assert.match(join, /<Action\s+iconOnly\s+aria-label=\{copied \? t\('spaces\.copied'\) : t\('spaces\.copy'\)\}[\s\S]*?navigator\.clipboard\.writeText\(cmd\)/)
  assert.doesNotMatch(join, /<Button\b|variant="outline"|rounded-2xl border/)
})

test('Disk usage shows three directories and requests confirmation before cleanup', () => {
  assert.match(resources, /\.sort\([^\n]+\)\.slice\(0, 3\)/)
  assert.match(resources, /role="meter"[\s\S]*?aria-valuetext=/)
  assert.match(resources, /<DialogTrigger[^\n]*>立即清理<\/DialogTrigger>[\s\S]*?<DialogContent/)
  assert.match(resources, /variant="destructive"\s+busy=\{cleanup\.isPending\}\s+onClick=\{\(\) => cleanup\.mutate\(space\.id/)
  assert.match(resources, /role="status"[\s\S]*?清理完成，本次释放/)
  assert.match(docs, /<ListRow\s+label=\{t\('onboard\.docs\.checking'\)\}\s+actions=\{<Badge tone="running"/)
  assert.match(docs, /<ListRow leading=\{<Badge tone="danger">\{t\('onboard\.docs\.errorTitle'\)\}/)
  assert.match(docs, /case 'ok':[\s\S]*?<ListRow meta=\{<Badge tone="success">/)
  assert.match(docs, /case 'empty':\s*return \(\s*<EmptyState scope="section" reason="new" title=\{t\('onboard\.docs\.empty'\)\}/)
  assert.match(docs, /<ListRow label=\{t\('onboard\.docs\.missingTitle'\)\} actions=\{<Badge tone="warning">/)
  assert.doesNotMatch(resources + docs, /<Button\b|<Pill\b|rounded-xl border bg-card/)
})

test('Login retains credential autofill, password masking and error association', () => {
  assert.match(login, /<Field id="login-user" label=\{t\('login\.user'\)\}>\s*<Control kind="input" autoComplete=\{isDemoEntry \? 'off' : 'username'\}/)
  assert.match(login, /<Field id="login-password" label=\{t\('login\.password'\)\} error=\{error \|\| undefined\}>\s*<Control kind="input" type="password" autoComplete=\{isDemoEntry \? 'off' : 'current-password'\}/)
  assert.match(login, /<Action type="submit" variant="primary"[^>]+busy=\{login\.isPending\}/)
  assert.doesNotMatch(login, /<(?:label|input|Button)\b/)
})

test('New project and setup keep autofill, space selection, merge choice and the setup redirect', () => {
  assert.match(project, /<Field id="np-repo" label=\{t\('onboard\.repo'\)\} hint=\{t\('onboard\.repoHint'\)\}>\s*<Control kind="input" required autoComplete="off"/)
  assert.match(project, /<Field id="np-name"[^>]*>\s*<Control kind="input" maxLength=\{40\} placeholder=\{autoName\}/)
  assert.match(project, /<Field id="np-target"[^>]*>\s*<Control kind="input" required[^>]*value=\{target\}/)
  assert.match(project, /<Field id="np-id"[^>]*hint=\{t\('onboard\.idHint'\)\}>\s*<Control kind="input" pattern="\[a-z0-9\]\[a-z0-9\\-\]\{0,39\}"[^>]*placeholder=\{projectId\}/)
  assert.match(project, /const chosen = picked \?\? list\.filter\(\(s\) => s\.state === 'online'\)\.map\(\(s\) => s\.id\)/)
  assert.match(project, /<Chip\s+key=\{sp\.id\}\s+pressed=\{on\}\s+onPressedChange=\{\(pressed\) => setPicked/)
  assert.match(project, /<Card as="section" width="wide" aria-labelledby="np-merge">[\s\S]*?<Segmented<'pr' \| 'direct'>\s+as="radio"[\s\S]*?value=\{mergeMode\}\s+onChange=\{setMergeMode\}/)
  assert.match(project, /<Action type="submit" variant="primary"[^>]+disabled=\{!canCreate\} busy=\{create\.isPending\}/)
  assert.match(project, /name: name\.trim\(\) \|\| autoName,[^\n]+mergeMode, spaces: chosen[\s\S]*?navigate\(\{ to: '\/p\/\$pid\/setup', params: \{ pid: p\.id \} \}\)/)
  assert.doesNotMatch(project, /<(?:button|Button|input|label)\b|rounded-xl border bg-card/)
  const pick = component(setup, 'PickSpaces')
  assert.match(pick, /scope="section" reason="new"[\s\S]*?render: <Link to="\/spaces" \/>, nativeButton: false, role: 'link'/)
  assert.match(pick, /<Action\s+key=\{sp\.id\}[\s\S]*?toggle\.mutate\(\{ spaceId: sp\.id, on: true \}\)/)
  assert.doesNotMatch(pick, /<button\b/)
})

test('Card surfaces, row focus and equal-height actions use shared responsive tokens', () => {
  const cardCss = read('components/patterns/card.css')
  const rowCss = read('components/patterns/list-row.css')
  const actionCss = read('components/patterns/action.css')
  const buttonCss = read('components/ui/button.css')
  assert.match(space, /bg-\[var\(--ui-surface-1\)\]/)
  assert.match(cardCss, /\[data-pattern-card\] \{[^}]*border: 1px solid var\(--ui-border-card\);[^}]*background: var\(--ui-surface-2\);/)
  assert.match(cardCss, /\[data-pattern-inset\] \{[^}]*background: var\(--ui-surface-3\);/)
  assert.match(rowCss, /a\[data-pattern-list-row\]\[data-interactive\]:focus-visible \{\s*outline: var\(--ui-focus-width\) solid var\(--ui-focus\);/)
  assert.match(buttonCss, /\[data-button-variant\] \{[^}]*min-block-size: var\(--button-height\);/)
  assert.match(buttonCss, /@media \(max-width: 768px\), \(pointer: coarse\) \{\s*\[data-button-variant\] \{\s*--button-height: var\(--ui-control-h-touch\);/)
  assert.match(actionCss, /@container \(max-width: 24rem\) \{\s*\[data-pattern-action-layout\] \{\s*flex-direction: column;/)
})
