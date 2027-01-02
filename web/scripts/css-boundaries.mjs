// css-boundaries: shared global stylesheets take no new component or page selectors.
// Global sheets are index.css plus every first-party sheet it reaches through @import. A stylesheet a
// component imports from its own module is not reachable that way, so it is never checked here.
import { posix } from 'node:path'

export const GLOBAL_ENTRY = 'web/src/index.css'

// Cross-component hooks a global rule may use. Every class, id and data attribute in a new global
// selector has to be listed; add one only when unrelated components share it.
const SHARED_CLASSES = new Set(['dark', 'no-scrollbar', 'pb-safe', 'pt-safe', 'filter-row', 'reading-width'])
const SHARED_ATTRIBUTES = new Set([
  // Shared behaviour and display types
  'data-icon-only', 'data-hover-icon', 'data-clickable', 'data-inline-ref', 'data-touch-pressed', 'data-surface',
  'data-motion-presence', 'data-motion-trigger', 'data-motion-fold', 'data-motion-stagger', 'data-motion-pressed',
  // Base UI state
  'data-disabled', 'data-open', 'data-side', 'data-starting-style', 'data-ending-style',
])

// Component files that index.css imports: each holds only rules for its own component.
const COMPONENT_SHEETS = new Map([['web/src/components/ui/button.css', /\[\s*data-button-/]])

// These blocks hold variables, frames or descriptors, not selectors.
const OPAQUE_AT_RULE = /^@(?:theme|font-face|property|counter-style|font-feature-values|page|view-transition|(?:-\w+-)?keyframes)\b/i

/** Splits CSS into selectors (one entry per comma-separated part) and @import specifiers. */
export function parseCss(css) {
  const selectors = []
  const imports = []
  const stack = []
  let prelude = ''
  let starts = [] // source line of each prelude character
  let line = 1
  let depth = 0

  const reset = () => { prelude = ''; starts = []; depth = 0 }
  const push = (text) => {
    for (const char of text) {
      prelude += char
      for (let n = 0; n < char.length; n += 1) starts.push(line)
      if (char === '\n') line += 1
    }
  }

  for (let i = 0; i < css.length;) {
    const char = css[i]
    if (css.startsWith('/*', i)) {
      const close = css.indexOf('*/', i + 2)
      const end = close < 0 ? css.length : close + 2
      line += css.slice(i, end).split('\n').length - 1
      i = end
    } else if (char === '\\') {
      push(css.slice(i, i + 2))
      i += 2
    } else if (char === '"' || char === "'") {
      let end = i + 1
      while (end < css.length && css[end] !== char) end += css[end] === '\\' ? 2 : 1
      push(css.slice(i, end + 1))
      i = end + 1
    } else if (depth === 0 && char === ';') {
      const spec = /^\s*@import\s+(?:url\(\s*)?["']?([^"')\s]+)/i.exec(prelude)
      if (spec) imports.push(spec[1])
      reset()
      i += 1
    } else if (depth === 0 && char === '{') {
      stack.push(openBlock(prelude, starts, stack.at(-1), selectors))
      reset()
      i += 1
    } else if (depth === 0 && char === '}') {
      stack.pop()
      reset()
      i += 1
    } else {
      if (char === '(' || char === '[') depth += 1
      if ((char === ')' || char === ']') && depth > 0) depth -= 1
      push(char)
      i += 1
    }
  }
  return { selectors, imports }
}

function openBlock(prelude, starts, parent = { path: '', opaque: false }, selectors) {
  const text = prelude.trim()
  if (parent.opaque || OPAQUE_AT_RULE.test(text)) return { path: parent.path, opaque: true }

  let source = prelude
  if (text.startsWith('@')) {
    const utility = /^@utility\s+(\S+)/i.exec(text)
    const isScope = /^@scope\b/i.test(text)
    if (!utility && !isScope) return parent // @layer, @media, @supports, @container…
    if (utility) source = prelude.replace(/@utility\s+/i, match => `${' '.repeat(match.length - 1)}.`)
  }
  const parts = splitSelectors(source).map(({ text: part, offset }) => ({
    path: parent.path ? `${parent.path} >> ${normalize(part)}` : normalize(part),
    line: starts[offset],
  }))
  selectors.push(...parts)
  return { path: parts.map(part => part.path).join(', '), opaque: false }
}

function splitSelectors(text) {
  const parts = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i <= text.length; i += 1) {
    const char = text[i]
    if (i === text.length || (char === ',' && depth === 0 && !quote)) {
      const part = text.slice(start, i)
      if (part.trim()) parts.push({ text: part.trim(), offset: start + part.search(/\S/) })
      start = i + 1
    } else if (char === '\\') i += 1
    else if (quote) quote = char === quote ? '' : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth -= 1
  }
  return parts
}

function normalize(selector) {
  return selector
    .replace(/\s+/g, ' ')
    .replace(/\s*([>+~,])\s*/g, '$1')
    .replace(/([([])\s+/g, '$1')
    .replace(/\s+([)\]])/g, '$1')
    .replace(/=(["'])([\w-]+)\1/g, '=$2')
}

/** Hooks in the selector that tie it to a component or page. */
function componentHooks(selector) {
  const hooks = []
  const rest = selector
    .replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""')
    .replace(/\[\s*([\w-]+)[^\]]*\]/g, (_, name) => {
      const attribute = name.toLowerCase()
      const identifies = attribute.startsWith('data-') || attribute === 'class' || attribute === 'id'
      if (identifies && !SHARED_ATTRIBUTES.has(attribute)) hooks.push(`[${attribute}]`)
      return ''
    })
  for (const [hook, kind, name] of rest.matchAll(/([.#])((?:\\.|[\w-]|[\u0080-\uffff])+)/g)) {
    if (kind === '#' || !SHARED_CLASSES.has(name)) hooks.push(hook)
  }
  return hooks
}

/** Reads the global sheets reachable from index.css. `read` returns null for a missing file. */
function loadGlobalSheets(read) {
  const sheets = new Map()
  const visit = (file) => {
    if (sheets.has(file)) return
    const css = read(file)
    if (css === null) return // npm package, or a path that does not exist
    const parsed = parseCss(css)
    sheets.set(file, parsed.selectors)
    for (const spec of parsed.imports) {
      visit(spec.startsWith('@/') ? `web/src/${spec.slice(2)}` : posix.join(posix.dirname(file), spec))
    }
  }
  visit(GLOBAL_ENTRY)
  return sheets
}

/**
 * Component selectors that occur more often in the head's global sheets than in the base's. Counting across
 * all sheets lets existing rules be edited, reformatted or moved, while a new rule, a repeated one and a
 * component sheet newly pulled into index.css are all reported.
 * @param isAdded (file, line) => whether the diff added that line; picks which duplicate to point at.
 */
export function findNewGlobalSelectors({ readBase, readHead, isAdded }) {
  const head = loadGlobalSheets(readHead)
  if (!head.has(GLOBAL_ENTRY)) throw new Error(`${GLOBAL_ENTRY} not found; update GLOBAL_ENTRY in css-boundaries.mjs`)

  const baseCount = new Map()
  for (const selectors of loadGlobalSheets(readBase).values()) {
    for (const { path } of selectors) baseCount.set(path, (baseCount.get(path) ?? 0) + 1)
  }

  const byPath = new Map()
  for (const [file, selectors] of head) {
    for (const { path, line } of selectors) {
      if (COMPONENT_SHEETS.get(file)?.test(path)) continue
      const hooks = componentHooks(path)
      if (hooks.length === 0) continue
      if (!byPath.has(path)) byPath.set(path, [])
      byPath.get(path).push({ file, line, selector: path, hooks: [...new Set(hooks)] })
    }
  }

  return [...byPath].flatMap(([path, found]) => {
    const extra = found.length - (baseCount.get(path) ?? 0)
    if (extra <= 0) return []
    return found.sort((a, b) => Number(isAdded(b.file, b.line)) - Number(isAdded(a.file, a.line))).slice(0, extra)
  })
}
