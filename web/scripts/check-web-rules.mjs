import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, exit } from 'node:process'
import { findNewGlobalSelectors } from './css-boundaries.mjs'

const args = argv.slice(2)
let ruleFilter = 'all'
let target = ''

for (const arg of args) {
  if (arg.startsWith('--rule=')) {
    ruleFilter = arg.slice('--rule='.length)
  } else if (!arg.startsWith('-')) {
    target = arg
  }
}

const VALID_RULES = new Set(['all', 'numeric-values', 'component-constraints', 'tabs-and-chips', 'css-boundaries', 'pattern-lockout', 'motion-tokens'])
if (!VALID_RULES.has(ruleFilter)) {
  console.error(`Unknown rule: ${ruleFilter}. Expected one of: ${Array.from(VALID_RULES).join(', ')}`)
  exit(2)
}

function getScopePrefixes() {
  const raw = process.env.SCOPE?.trim()
  if (!raw) return ['web/src/']
  return raw.split(/\s+/).filter(Boolean)
}

function inScope(filePath, prefixes) {
  return prefixes.some(prefix => filePath.startsWith(prefix) || filePath === prefix.replace(/\/$/, ''))
}

function gitDiff(rangeArgs) {
  return execFileSync('git', ['diff', '--unified=0', '--no-color', ...rangeArgs], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
}

function loadDiff() {
  if (target) {
    return gitDiff([`${target}...HEAD`])
  }
  // Local fallback: check staged + unstaged working tree changes against HEAD.
  return gitDiff(['HEAD'])
}

function isCodeFile(file) {
  return /\.(?:tsx?|jsx?|css)$/.test(file)
}

function isExemptNumeric(file) {
  return (
    file.endsWith('/styles/tokens.css') ||
    file.includes('/components/ui/') ||
    file.includes('/mock/')
  )
}

function isExemptTabs(file) {
  return (
    file.endsWith('/components/patterns/segmented.tsx') ||
    file.endsWith('/components/ui/toggle-group.tsx')
  )
}

const NUMERIC_TAILWIND_RE =
  /\b(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|rounded(?:-[trbl]{1,2})?|text|h|min-h|max-h|w|min-w|max-w|size)-\[(?!1px\])(\d+(?:\.\d+)?(?:px|rem))\]/g
const INLINE_STYLE_PX_RE = /style\s*=\s*\{\{[^}]*:\s*(?:['"`])?(?!1px\b)(\d+(?:\.\d+)?px)(?:['"`])?/g

const MEDIA_WIDTH_RE = /@media\s*\([^)]*(?:max|min)-(?:width|inline-size)\s*:\s*(\d+(?:\.\d+)?)(px|rem)/i
const STANDARD_PX_BREAKPOINTS = new Set([767, 768, 769, 1023, 1024])
const STANDARD_REM_BREAKPOINTS = new Set([48, 64])
const ARBITRARY_BREAKPOINT_RE = /\b(?:max|min)-\[\d+(?:\.\d+)?(?:px|rem)\]:/
const INNER_WIDTH_RE = /\bwindow\.innerWidth\s*[<>!=]=?\s*\d+/

// web-motion-tokens (T-714 C1): durations and easings come only from --ui-motion-* tokens.
const MOTION_CONTEXT_RE = /\b(?:transition|animation|duration|easing|delay)\b|transition-|animation-|\.animate\(/i
const MOTION_RULES = [
  { re: /cubic-bezier\(|steps\(\s*\d/g, what: 'custom easing curve' },
  { re: /(?<![\w-])duration-(?:\d+|\[[^\]]+\])(?![\w-])/g, what: 'Tailwind duration class' },
  { re: /(?<![\w-])(?:delay|ease)-\[(?!var\(--ui-motion-)[^\]]+\]/g, what: 'Tailwind arbitrary delay/ease' },
  { re: /(?<![\w-])ease-(?:linear|in|out|in-out)(?![\w-])/g, what: 'Tailwind easing class', css: false },
]
const MOTION_CONTEXT_RULES = [
  { re: /(?<![\w.-])\d*\.?\d+m?s\b/g, what: 'literal duration' },
  { re: /(?<![\w-])(?:ease|ease-in|ease-out|ease-in-out|linear)(?![\w-])/g, what: 'keyword easing' },
  { re: /\bduration\s*:\s*(?!0(?![\d.]))\d+(?:\.\d+)?/g, what: 'numeric duration option (0 is allowed for reduced motion)' },
]

function isExemptMotion(file) {
  return file.endsWith('/styles/tokens.css') || file.includes('/mock/')
}

const SEGMENTED_OR_TOGGLE_RE = /(?:<Segmented\b|<ToggleGroup\b|components\/patterns\/segmented|components\/ui\/toggle-group)/

function parseAddedLines(diffText, prefixes) {
  const entries = []
  let currentFile = null
  let currentLine = 0

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim()
      continue
    }
    if (rawLine.startsWith('+++ /dev/null')) {
      currentFile = null
      continue
    }
    if (rawLine.startsWith('@@ ')) {
      const match = /\+(\d+)/.exec(rawLine)
      currentLine = match ? Number.parseInt(match[1], 10) : 0
      continue
    }
    if (!currentFile || !inScope(currentFile, prefixes) || !isCodeFile(currentFile)) {
      continue
    }
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      entries.push({ file: currentFile, line: currentLine, text: rawLine.slice(1) })
      currentLine += 1
    }
  }
  return entries
}

const prefixes = getScopePrefixes()
const diffText = loadDiff()
const added = parseAddedLines(diffText, prefixes)
const errors = []

const checkNumeric = ruleFilter === 'all' || ruleFilter === 'numeric-values'
const checkConstraints = ruleFilter === 'all' || ruleFilter === 'component-constraints'
const checkTabs = ruleFilter === 'all' || ruleFilter === 'tabs-and-chips'
const checkBoundaries = ruleFilter === 'all' || ruleFilter === 'css-boundaries'
const checkPatternLockout = ruleFilter === 'all' || ruleFilter === 'pattern-lockout'
const checkMotion = ruleFilter === 'all' || ruleFilter === 'motion-tokens'

for (const { file, line, text } of added) {
  const trimmed = text.trim()
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue

  if (checkNumeric && !isExemptNumeric(file)) {
    for (const match of text.matchAll(NUMERIC_TAILWIND_RE)) {
      errors.push(`${file}:${line} [web-token-numeric-values] Avoid arbitrary pixel/rem Tailwind value "${match[0]}"; use a --ui-* token or semantic scale.`)
    }
    for (const match of text.matchAll(INLINE_STYLE_PX_RE)) {
      errors.push(`${file}:${line} [web-token-numeric-values] Avoid hardcoded px in inline style "${match[1]}"; use a --ui-* token.`)
    }
  }

  if (checkConstraints) {
    const mediaMatch = MEDIA_WIDTH_RE.exec(text)
    if (
      mediaMatch &&
      !(mediaMatch[2].toLowerCase() === 'px' && STANDARD_PX_BREAKPOINTS.has(Number(mediaMatch[1]))) &&
      !(mediaMatch[2].toLowerCase() === 'rem' && STANDARD_REM_BREAKPOINTS.has(Number(mediaMatch[1])))
    ) {
      errors.push(`${file}:${line} [web-layout-fix-on-component-constraints] Avoid adding single-width @media query; fix component constraints or use project breakpoints.`)
    }
    if (ARBITRARY_BREAKPOINT_RE.test(text)) {
      errors.push(`${file}:${line} [web-layout-fix-on-component-constraints] Avoid arbitrary breakpoint utility (max-/min-[Npx]:); use md:/lg: or component constraints.`)
    }
    if (INNER_WIDTH_RE.test(text)) {
      errors.push(`${file}:${line} [web-layout-fix-on-component-constraints] Avoid window.innerWidth numeric branch; use useIsDesktop() or CSS constraints.`)
    }
  }

  if (checkMotion && !isExemptMotion(file)) {
    const hits = new Set()
    const isCss = file.endsWith('.css')
    for (const { re, what, css } of MOTION_RULES) {
      if (isCss && css === false) continue
      for (const match of text.matchAll(re)) hits.add(`${what} "${match[0]}"`)
    }
    if (MOTION_CONTEXT_RE.test(text)) {
      for (const { re, what } of MOTION_CONTEXT_RULES) {
        for (const match of text.matchAll(re)) hits.add(`${what} "${match[0].trim()}"`)
      }
    }
    for (const hit of hits) {
      errors.push(`${file}:${line} [web-motion-tokens] Hardcoded ${hit}; use var(--ui-motion-*) or the helpers in web/src/lib/motion.ts.`)
    }
  }

  if (checkPatternLockout && !file.startsWith('web/src/components/ui/') && !file.startsWith('web/src/components/patterns/')) {
    const isHeaderWrapper = file === 'web/src/components/layout/page-top-bar.tsx' || file === 'web/src/components/layout/mobile-page-header.tsx'
    if (!isHeaderWrapper && (/(?:from\s+['"]@\/components\/ui\/button['"]|<Button\b)/.test(text))) {
      errors.push(`${file}:${line} [pattern-lockout] Use <Action> from @/components/patterns instead of legacy <Button> from @/components/ui/button.`)
    }
    if (/<input\b/.test(text) && !/\btype=(?:['"](?:file|checkbox|radio)['"]|\{)/.test(text) && !/\bhidden\b/.test(text)) {
      errors.push(`${file}:${line} [pattern-lockout] Use <Control kind="input"> from @/components/patterns instead of raw <input>.`)
    }
    if (file !== 'web/src/components/chat/index.tsx' && /<textarea\b/.test(text)) {
      errors.push(`${file}:${line} [pattern-lockout] Use <Control kind="textarea"> from @/components/patterns instead of raw <textarea>.`)
    }
  }

  if (checkTabs && !isExemptTabs(file) && SEGMENTED_OR_TOGGLE_RE.test(text)) {
    errors.push(`${file}:${line} [web-component-tabs-and-chips] Use underline Tabs ([role=tablist]) or Chip (button[aria-pressed]) instead of Segmented/ToggleGroup.`)
  }

  if (checkBoundaries && file.endsWith('.css')) {
    if (text.includes('!important')) {
      errors.push(`${file}:${line} [css-boundaries] Avoid adding !important in CSS; fix cascade layers or component constraints instead.`)
    }
  }
}

if (checkBoundaries) {
  const git = (...gitArgs) => execFileSync('git', gitArgs, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  const repoRoot = git('rev-parse', '--show-toplevel').trim()
  const orNull = (read) => { try { return read() } catch { return null } }
  const readAt = (ref) => (file) => orNull(() => git('show', `${ref}:${file}`))
  // Same two sides as loadDiff(): merge base and HEAD, or HEAD and the working tree.
  const readBase = readAt(target ? git('merge-base', target, 'HEAD').trim() : 'HEAD')
  const readHead = target ? readAt('HEAD') : (file) => orNull(() => readFileSync(join(repoRoot, file), 'utf8'))
  const addedLines = new Set(added.map(({ file, line }) => `${file}:${line}`))

  for (const { file, line, selector, hooks } of findNewGlobalSelectors({ readBase, readHead, isAdded: (file, line) => addedLines.has(`${file}:${line}`) })) {
    if (!inScope(file, prefixes)) continue
    errors.push(`${file}:${line} [css-boundaries] Do not add component/page selector "${selector}" to a global stylesheet (${hooks.join(', ')}); put it in a CSS file the component imports, or use Tailwind utilities. Hooks shared across components are listed in web/scripts/css-boundaries.mjs.`)
  }
}

if (checkPatternLockout) {
  function walkSrc(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walkSrc(full, out)
      else if (/\.(?:tsx?|jsx?)$/.test(entry.name)) out.push(full)
    }
    return out
  }

  const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const scanRoots = ['web/src/pages', 'web/src/components']
  const allFiles = scanRoots.flatMap((rel) => walkSrc(join(repoRoot, rel)))

  for (const absPath of allFiles) {
    const file = absPath.slice(repoRoot.length + 1)
    if (!inScope(file, prefixes)) continue
    if (file.startsWith('web/src/components/ui/') || file.startsWith('web/src/components/patterns/')) continue

    const lines = readFileSync(absPath, 'utf8').split('\n')
    const isLayout = file.startsWith('web/src/components/layout/')
    const isTaskDrawer = file === 'web/src/components/task/drawer.tsx'
    const isGroupShell = file === 'web/src/pages/group.tsx'

    lines.forEach((text, idx) => {
      const line = idx + 1
      const trimmed = text.trim()
      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) return

      if (!isLayout && !isTaskDrawer && /\b(?:DialogContent|SheetContent|DrawerContent)\b/.test(text)) {
        errors.push(`${file}:${line} [pattern-lockout] Use ModalDialog, ConfirmDialog, FormOverlay, or SideSheet from @/components/patterns instead of raw DialogContent/SheetContent/DrawerContent.`)
      }
      if (/<select\b/.test(text) || (/kind=["']select["']/.test(text) && /\bnative\b/.test(text))) {
        errors.push(`${file}:${line} [pattern-lockout] Use Combobox or Select + <Control kind="select"> instead of native <select>.`)
      }
      if (!isLayout && !isGroupShell && /\b(?:DesktopPageHeader|MobilePageHeader)\b/.test(text)) {
        errors.push(`${file}:${line} [pattern-lockout] Use PageTopBar from @/components/layout/page-top-bar instead of DesktopPageHeader/MobilePageHeader.`)
      }
    })
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  exit(1)
}

console.log(`Web static rules check passed (rule=${ruleFilter}, target=${target || 'HEAD'}).`)
