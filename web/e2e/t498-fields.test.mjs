import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const pattern = file => read(`../src/components/patterns/${file}`)
const field = pattern('field.tsx')
const fieldCss = pattern('field.css')
const empty = pattern('empty-state.tsx')
const emptyCss = pattern('empty-state.css')
const segmented = pattern('segmented.tsx')
const row = pattern('list-row.tsx')
const rowCss = pattern('list-row.css')
const tokens = read('../src/styles/tokens.css')

function rule(css, selector) {
  const match = css.match(new RegExp(`^\\s*${RegExp.escape(selector)}\\s*\\{([^{}]*)\\}`, 'm'))
  assert.ok(match, `Missing CSS rule for ${selector}`)
  return match[1].trim().replace(/\s+/g, ' ')
}

function declaration(css, selector, property, value) {
  assert.match(rule(css, selector), new RegExp(`(?:^|; )${RegExp.escape(property)}: ${RegExp.escape(value)};`))
}

test('C1/C3: Field labels native and controlled children and links hint and validation text', () => {
  assert.match(field, /<Label htmlFor=\{id\}>\{label\}<\/Label>/)
  assert.match(field, /const hintId = hint != null \? `\$\{id\}-hint` : undefined/)
  assert.match(field, /const errorId = error != null \? `\$\{id\}-error` : undefined/)
  assert.match(field, /\[children\.props\['aria-describedby'\], hintId, errorId\]\.filter\(Boolean\)\.join\(' '\)/)
  assert.match(field, /cloneElement\(children, \{\s*id,\s*'aria-invalid': errorId \? true : children\.props\['aria-invalid'\],\s*'aria-describedby': descriptions \|\| undefined,\s*\}\)/)
  assert.match(field, /hintId && <div id=\{hintId\} data-pattern-field-hint="">\{hint\}<\/div>/)
  assert.match(field, /errorId && <div id=\{errorId\} data-pattern-field-error="" role="alert">\{error\}<\/div>/)
  declaration(fieldCss, '[data-pattern-field]', 'gap', 'var(--ui-space-4)')
  declaration(fieldCss, ':is([data-pattern-field], [data-pattern-switch-field]) + :is([data-pattern-field], [data-pattern-switch-field])', 'margin-block-start', 'var(--ui-space-24)')
})

test('C1: Control forwards primitive props and has 16px editing text and 40/44px sizing', () => {
  for (const [kind, primitive, props] of [['input', 'Input', 'input'], ['textarea', 'Textarea', 'textarea']]) {
    assert.match(field, new RegExp(`case '${kind}': \\{\\s*const \\{ kind, \\.\\.\\.${props} \\} = props\\s*return <${primitive} \\{\\.\\.\\.${props}\\} data-pattern-control=\\{kind\\} />`))
  }
  assert.match(field, /if \(props\.native\) \{\s*const \{ kind, native: _native, \.\.\.select \} = props\s*return <select \{\.\.\.select\} data-pattern-control=\{kind\} \/>/)
  assert.match(field, /const \{ kind, native: _native, \.\.\.trigger \} = props\s*return <SelectTrigger \{\.\.\.trigger\} data-pattern-control=\{kind\} \/>/)
  declaration(fieldCss, '[data-pattern-control]', 'font-size', 'var(--ui-space-16)')
  declaration(tokens, ':root', '--ui-space-16', '16px')
  declaration(tokens, ':root', '--ui-control-h', '40px')
  declaration(tokens, ':root', '--ui-control-h-touch', '44px')
  const controls = '[data-pattern-control],\n[data-pattern-switch-field],\n[data-pattern-segmented]'
  declaration(fieldCss, controls, '--field-control-height', 'var(--ui-control-h)')
  const touch = fieldCss.match(/@media \(max-width: 768px\), \(pointer: coarse\)\s*\{([\s\S]*?\n\})/)
  assert.ok(touch)
  for (const selector of controls.split('\n')) assert.ok(touch[1].includes(selector))
  assert.match(touch[1], /--field-control-height: var\(--ui-control-h-touch\);/)
  declaration(fieldCss, '[data-pattern-control="input"],\n[data-pattern-control="select"]', 'block-size', 'var(--field-control-height)')
  declaration(fieldCss, '[data-pattern-control="textarea"]', 'field-sizing', 'content')
  declaration(fieldCss, '[data-pattern-control="textarea"]', 'block-size', 'auto')
  declaration(fieldCss, '[data-pattern-control][aria-invalid="true"]', 'border-color', 'var(--ui-danger)')
})

test('C1: three EmptyState scopes distinguish creation and filter reset through Action', () => {
  assert.match(empty, /scope: 'page' \| 'section' \| 'rail'/)
  assert.match(empty, /reason: 'new' \| 'filtered'/)
  assert.match(empty, /'data-pattern-empty-state': scope,\s*'data-reason': reason/)
  assert.match(empty, /scope !== 'rail' && <div data-pattern-empty-icon="" aria-hidden="true">\{icon \?\? <Inbox \/>\}/)
  assert.match(empty, /action\?: ActionProps/)
  assert.match(empty, /action && <Action \{\.\.\.action\} variant=\{action\.variant \?\? \(reason === 'new' \? 'primary' : 'secondary'\)\} \/>/)
  assert.doesNotMatch(empty, /<(?:Button|button)\b/)
  declaration(emptyCss, '[data-pattern-empty-state="page"]', 'border', '1px solid var(--ui-border-card)')
  declaration(emptyCss, '[data-pattern-empty-state="section"]', 'background', 'var(--ui-surface-2)')
  declaration(emptyCss, '[data-pattern-empty-icon]', 'inline-size', 'var(--ui-empty-icon)')
  declaration(emptyCss, '[data-pattern-empty-icon]', 'block-size', 'var(--ui-empty-icon)')
  declaration(tokens, ':root', '--ui-empty-icon', '40px')
  declaration(emptyCss, '[data-pattern-empty-state="rail"]', 'flex-direction', 'row')
  declaration(emptyCss, '[data-pattern-empty-state="rail"] :is([data-pattern-empty-title], [data-pattern-empty-detail])', 'white-space', 'nowrap')
})

test('C3: QueryView keeps pending, failed with retry, and empty results separate', () => {
  const common = read('../src/components/common/index.tsx')
  const query = common.slice(common.indexOf('export function QueryView'), common.indexOf('export function CopyCommand'))
  assert.match(query, /if \(query\.isPending\) return <>\{loading \?\? <ListSkeleton \/>\}<\/>[\s\S]*?if \(query\.isError && query\.data === undefined\) return <>\{error \? error\(\(\) => query\.refetch\(\)\) : <ErrorState onRetry=\{\(\) => query\.refetch\(\)\} \/>\}<\/>[\s\S]*?if \(blank\) return <>\{empty\}<\/>/)
  assert.match(query, /isEmpty\?\.\(data\)/)
})

test('C1: Segmented uses role-specific state and one tab stop with wrapping keyboard selection', () => {
  assert.match(segmented, /role: tabs \? 'tablist' : 'radiogroup'/)
  assert.match(segmented, /role=\{tabs \? 'tab' : 'radio'\}/)
  assert.match(segmented, /aria-checked=\{tabs \? undefined : value === option\.value\}/)
  assert.match(segmented, /aria-selected=\{tabs \? value === option\.value : undefined\}/)
  assert.match(segmented, /disabled=\{option\.disabled\}\s*tabIndex=\{tabStop === option \? 0 : -1\}/)
  assert.match(segmented, /const enabled = options\.filter\(option => !option\.disabled\)/)
  assert.match(segmented, /const tabStop = enabled\.find\(option => option\.value === value\) \?\? enabled\[0\]/)
  assert.match(segmented, /findIndex\(option => buttons\.current\.get\(option\.value\) === event\.target\)\s*if \(index === -1\) return/)
  assert.match(segmented, /event\.key === 'ArrowRight' \|\| \(!tabs && event\.key === 'ArrowDown'\)\) \{\s*next = index === last \? 0 : index \+ 1/)
  assert.match(segmented, /event\.key === 'ArrowLeft' \|\| \(!tabs && event\.key === 'ArrowUp'\)\) \{\s*next = index === 0 \? last : index - 1/)
  assert.match(segmented, /event\.key === 'Home'\) \{\s*next = 0\s*\} else if \(event\.key === 'End'\) \{\s*next = last/)
  assert.match(segmented, /event\.preventDefault\(\)\s*const nextValue = enabled\[next\]\.value\s*if \(nextValue !== value\) onChange\(nextValue\)\s*buttons\.current\.get\(nextValue\)\?\.focus\(\)/)
})

test('C1: SwitchField associates its label and delegates controlled keyboard behavior to ui/switch', () => {
  assert.match(field, /<Label id=\{labelId\} htmlFor=\{id\}>\{label\}<\/Label>/)
  assert.match(field, /render = <button type="button" \/>/)
  assert.match(field, /<Switch\s+\{\.\.\.props\}\s+id=\{id\}\s+render=\{render\}\s+nativeButton\s+data-pattern-switch=""\s+aria-label=\{ariaLabel\}\s+aria-labelledby=\{labelledBy \?\? \(ariaLabel \? undefined : labelId\)\}\s+aria-describedby=\{\[describedBy, hintId\]\.filter\(Boolean\)\.join\(\x27 \x27\) \|\| undefined\}\s+checked=\{checked\}\s+onCheckedChange=\{onCheckedChange\}\s+disabled=\{disabled\}/)
  assert.match(field, /onCheckedChange: NonNullable<ComponentProps<typeof Switch>\['onCheckedChange'\]>/)
  declaration(fieldCss, '[data-pattern-switch]', 'inline-size', 'var(--field-control-height)')
  declaration(fieldCss, '[data-pattern-switch]', 'block-size', 'var(--field-control-height)')
  declaration(fieldCss, '[data-pattern-switch]::after', 'content', 'none')
})

test('C1: ListRow preserves native table cells and changes only interactive background on hover', () => {
  assert.match(row, /as\?: 'li' \| 'div' \| 'tr'/)
  assert.match(row, /const Slot = as === 'tr' \? 'td' : 'div'/)
  assert.match(row, /defaultTagName: as/)
  assert.match(row, /'data-interactive': interactive \|\| undefined/)
  assert.match(row, /<Slot data-pattern-row-leading="">\{leading\}<\/Slot>[\s\S]*<Slot data-pattern-row-copy="">[\s\S]*?<\/Slot>[\s\S]*?\{children\}\s*\{actions != null && <Slot data-pattern-row-actions-cell="">/)
  assert.doesNotMatch(rule(rowCss, 'tr[data-pattern-list-row] > :is(th, td)'), /\bdisplay:|\b(?:min-)?(?:height|block-size):/)
  declaration(rowCss, '[data-pattern-list-row]:not(tr)', 'display', 'flex')
  assert.match(rowCss, /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\[data-pattern-list-row\]\[data-interactive\]:hover/)
  assert.equal(rule(rowCss, '[data-pattern-list-row][data-interactive]:hover'), 'background-color: var(--ui-surface-3);')
  assert.equal(rule(rowCss, '[data-pattern-list-row][data-interactive]:focus-within'), 'background-color: var(--ui-surface-3);')
  assert.equal([...rowCss.matchAll(/:hover/g)].length, 1)
})
