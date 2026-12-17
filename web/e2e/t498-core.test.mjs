import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const pattern = file => read(`../src/components/patterns/${file}`)
const card = pattern('card.tsx')
const cardCss = pattern('card.css')
const action = pattern('action.tsx')
const actionCss = pattern('action.css')
const labels = pattern('labels.tsx')
const labelsCss = pattern('labels.css')
const tokens = read('../src/styles/tokens.css')

function rule(css, selector) {
  const match = css.match(new RegExp(`(?<!,\\n)^${RegExp.escape(selector)}\\s*\\{([^{}]*)\\}`, 'm'))
  assert.ok(match, `Missing CSS rule for ${selector}`)
  return match[1]
}

function hasDeclaration(css, property, value) {
  assert.match(css, new RegExp(`(?:^|;)\\s*${RegExp.escape(property)}:\\s*${RegExp.escape(value)};`, 'm'))
}

test('C1: cards expose three responsive widths and tokenized outer and inner surfaces', () => {
  assert.match(card, /as\?: 'article' \| 'section' \| 'div'/)
  assert.match(card, /as = 'article', width = 'standard'/)
  assert.match(card, /defaultTagName: as/)
  assert.match(card, /'data-pattern-card': width/)
  assert.match(card, /<Text kind="title"[^>]*>\{heading\}<\/Text>/)
  assert.match(card, /<Text kind="meta">\{meta\}<\/Text>/)
  assert.match(card, /\{children\}\s*\{actions != null && <footer>\{actions\}<\/footer>\}/)

  const outer = rule(cardCss, '[data-pattern-card]')
  hasDeclaration(outer, 'inline-size', '100%')
  hasDeclaration(outer, 'padding', 'var(--ui-space-card)')
  hasDeclaration(outer, 'gap', 'var(--ui-space-16)')
  hasDeclaration(outer, 'border-radius', 'var(--ui-radius-card)')
  hasDeclaration(outer, 'border', '1px solid var(--ui-border-card)')
  hasDeclaration(outer, 'background', 'var(--ui-surface-2)')
  for (const [width, pixels] of [['compact', 360], ['standard', 560], ['wide', 960]]) {
    hasDeclaration(rule(cardCss, `[data-pattern-card="${width}"]`), 'max-inline-size', `var(--ui-card-w-${width})`)
    hasDeclaration(rule(tokens, ':root'), `--ui-card-w-${width}`, `${pixels}px`)
  }
  hasDeclaration(rule(cardCss, '[data-pattern-card] + [data-pattern-card]'), 'margin-block-start', 'var(--ui-space-20)')

  assert.match(card, /'data-pattern-inset': ''/)
  const inset = rule(cardCss, '[data-pattern-inset]')
  hasDeclaration(inset, 'background', 'var(--ui-surface-3)')
  hasDeclaration(inset, 'padding', 'var(--ui-space-12)')
  hasDeclaration(inset, 'border-radius', 'max(0px, calc(var(--ui-radius-card) - var(--ui-space-card)))')
  assert.doesNotMatch(inset, /\bborder:/)
  assert.doesNotMatch(cardCss, /:hover|box-shadow/)
  assert.match(tokens, /html\.dark\s*\{\s*color-scheme: dark;\s*background-color: var\(--ui-surface-1\)/)
  for (const surface of [1, 2, 3]) {
    assert.match(rule(tokens, ':root'), new RegExp(`--ui-surface-${surface}:`))
    assert.match(rule(tokens, '.dark'), new RegExp(`--ui-surface-${surface}:`))
  }
})

test('C1: text uses all three type and ink tiers with tabular numerals on request', () => {
  assert.match(card, /'data-pattern-text': kind/)
  assert.match(card, /'data-numeric': numeric \|\| undefined/)
  for (const [kind, tier, pixels] of [['title', 1, 20], ['body', 2, 14], ['meta', 3, 12]]) {
    const text = rule(cardCss, `[data-pattern-text="${kind}"]`)
    hasDeclaration(text, 'font-size', `var(--ui-text-${tier})`)
    hasDeclaration(text, 'color', `var(--ui-ink-${tier})`)
    assert.match(rule(tokens, '.dark'), new RegExp(`--ui-ink-${tier}:`))
    hasDeclaration(rule(tokens, ':root'), `--ui-text-${tier}`, `${pixels}px`)
  }
  const title = rule(cardCss, '[data-pattern-text="title"]')
  hasDeclaration(title, 'font-weight', '600')
  hasDeclaration(title, 'letter-spacing', '-0.025em')
  hasDeclaration(rule(cardCss, '[data-pattern-text="body"]'), 'line-height', '1.5')
  hasDeclaration(rule(cardCss, '[data-pattern-text="meta"]'), 'font-weight', '400')
  hasDeclaration(rule(cardCss, '[data-pattern-text][data-numeric]'), 'font-variant-numeric', 'tabular-nums')
})

test('C1/C3: Action opts out of legacy utilities and shares one size system across input modes', () => {
  const button = read('../src/components/ui/button.tsx')
  assert.match(button, /variant = "default",\s*size = "default"/)
  assert.match(button, /unstyled = false/)
  assert.match(button, /className=\{unstyled \? className : cn\(buttonVariants\(\{ variant, size, className \}\)\)\}/)
  assert.match(action, /<Button\s+\{\.\.\.props\}\s+unstyled/)
  assert.match(action, /variant = 'secondary',\s*size = 'regular'/)
  assert.match(action, /data-size=\{iconOnly \? 'compact' : size\}/)
  assert.match(action, /iconOnly: true; 'aria-label': string/)
  assert.match(action, /iconOnly: true; 'aria-label'\?: string; 'aria-labelledby': string/)
  assert.match(action, /type = 'button'/)
  assert.match(action, /type=\{type\}/)

  hasDeclaration(rule(actionCss, '[data-pattern-action-row]'), 'container-type', 'inline-size')
  hasDeclaration(rule(actionCss, '[data-pattern-action],\n[data-pattern-action-row]'), '--action-height', 'var(--ui-control-h)')
  hasDeclaration(rule(actionCss, '[data-pattern-action][data-size="compact"],\n[data-pattern-action-row][data-size="compact"]'), '--action-height', 'var(--ui-control-h-compact)')
  assert.match(actionCss, /@media \(max-width: 768px\), \(pointer: coarse\)\s*\{\s*\[data-pattern-action\],\s*\[data-pattern-action\]\[data-size="compact"\],\s*\[data-pattern-action-row\],\s*\[data-pattern-action-row\]\[data-size="compact"\]\s*\{\s*--action-height: var\(--ui-control-h-touch\);/)
  const base = rule(actionCss, '[data-pattern-action]')
  hasDeclaration(base, 'block-size', 'var(--action-height)')
  hasDeclaration(base, 'min-inline-size', 'var(--action-height)')
  hasDeclaration(base, 'border-radius', 'var(--ui-radius-control)')
  hasDeclaration(base, 'border', '1px solid var(--ui-border-control)')
  hasDeclaration(rule(actionCss, '[data-pattern-action][data-icon-only]'), 'inline-size', 'var(--action-height)')
  hasDeclaration(rule(actionCss, '[data-pattern-action][data-pattern-label]'), 'border-radius', 'var(--ui-radius-pill)')
  for (const [suffix, pixels] of [['', 40], ['-compact', 32], ['-touch', 44]]) {
    hasDeclaration(rule(tokens, ':root'), `--ui-control-h${suffix}`, `${pixels}px`)
  }
})

test('C1: focus stays visible, busy keeps the original content and disables activation', () => {
  const focus = rule(actionCss, '[data-pattern-action]:focus-visible')
  hasDeclaration(focus, 'outline', 'var(--ui-focus-width) solid var(--ui-focus)')
  hasDeclaration(rule(tokens, ':root'), '--ui-focus-width', '2px')
  assert.match(action, /disabled=\{disabled \|\| busy\}/)
  assert.match(action, /aria-busy=\{busy \|\| ariaBusy\}/)
  assert.match(action, /focusableWhenDisabled=\{focusableWhenDisabled \|\| \(busy && !disabled\)\}/)
  assert.match(action, /disabledReason=\{disabledReason\}/)
  const component = action.slice(action.indexOf('export function Action('), action.indexOf('type ActionDescription'))
  assert.match(component, /<Button\s+\{\.\.\.props\}[\s\S]+?\/>/)
  assert.doesNotMatch(component, /children\s*=|children:|busy\s*\?/)
})

test('C1: ActionRow accepts a single primary and isolates danger from the secondary group', () => {
  assert.match(action, /primary\?: ActionDescription\s+others\?: readonly OtherAction\[\]\s+danger\?: ActionDescription/)
  assert.match(action, /type OtherAction = ActionDescription & \{ variant\?: 'secondary' \| 'ghost' \}/)
  assert.equal([...action.matchAll(/<Action[^>]*variant="primary"/g)].length, 1)
  assert.match(action, /primary && <Action \{\.\.\.primary\} variant="primary"/)
  assert.match(action, /danger && <Action \{\.\.\.danger\} variant="destructive"/)
  assert.match(action, /\{align === 'end' && destructive\}\s*<div data-pattern-action-group="">\s*\{align === 'start' && main\}[\s\S]+\{align === 'end' && main\}\s*<\/div>\s*\{align === 'start' && destructive\}/)
  assert.match(action, /variant=\{variant === 'ghost' \? 'ghost' : 'secondary'\}/)
  hasDeclaration(rule(actionCss, '[data-pattern-action-row] [data-pattern-action]'), '--action-height', 'inherit')
  hasDeclaration(rule(actionCss, '[data-pattern-action-layout],\n[data-pattern-action-group]'), 'gap', 'var(--ui-space-8)')
  hasDeclaration(rule(actionCss, '[data-pattern-action-layout]'), 'gap', 'var(--ui-space-12)')
  assert.match(actionCss, /@container \(max-width: 24rem\)[\s\S]+\[data-pattern-action-row\] \[data-pattern-action="primary"\]\s*\{\s*order: -1;/)
})

test('C1: Badge, Chip, Pill and Tag retain distinct semantics and share action sizing', () => {
  const badge = labels.slice(labels.indexOf('export function Badge'), labels.indexOf('type LabelActionProps'))
  assert.match(badge, /defaultTagName: 'span'/)
  assert.match(badge, /'data-pattern-badge': palette/)
  assert.match(badge, /pillPalette\[tone\]/)
  assert.match(badge, /pillStyle\[palette\]\.icon/)
  assert.match(badge, /data-pattern-badge-mark="" aria-hidden="true">\{mark\}/)
  assert.match(badge, /data-pattern-badge-dot/)
  assert.doesNotMatch(labelsCss, /:hover/)
  hasDeclaration(rule(labelsCss, '[data-pattern-badge="running"] [data-pattern-badge-mark]'), 'color', 'var(--ui-running)')
  hasDeclaration(rule(labelsCss, '[data-pattern-badge="danger"]'), 'color', 'var(--ui-danger)')

  const chip = labels.slice(labels.indexOf('export function Chip'), labels.indexOf('export function Pill'))
  assert.match(chip, /<Action\s+\{\.\.\.props\}\s+size="compact"\s+data-pattern-label="chip"\s+aria-pressed=\{pressed\}/)
  assert.match(chip, /onPressedChange\(!pressed\)/)
  assert.match(labels, /return <Action \{\.\.\.props\} size="compact" variant="ghost" data-pattern-label="pill" \/>/)
  assert.match(labels, /onClick: NonNullable<ActionProps\['onClick'\]>/)
  assert.match(labels, /'data-pattern-tag': ''[\s\S]+<span data-pattern-tag-label="">\{label\}<\/span>\s*<Action\s+ref=\{removeRef\}\s+size="compact"\s+variant="ghost"\s+iconOnly\s+data-pattern-label="remove"\s+aria-label=\{removeLabel\}\s+onClick=\{onRemove\}/)
})

test('C1/C3: pattern CSS is imported by the owners and uses tokens for dimensions and colors', () => {
  for (const component of ['card', 'action', 'labels']) {
    assert.ok(pattern(`${component}.tsx`).includes(`import './${component}.css'`))
  }
  assert.doesNotMatch(read('../src/index.css'), /components\/patterns/)
  assert.doesNotMatch(cardCss + actionCss + labelsCss, /\b(?!(?:0|1|768)px\b)\d+px\b|#[\da-f]{3,8}\b/i)
  assert.doesNotMatch(card + action + labels, /(?:['"\s])(?:h-|w-|size-|rounded-)\d+\b/)
})
