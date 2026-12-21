import { execFileSync } from 'node:child_process'
import { argv, exit } from 'node:process'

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

const VALID_RULES = new Set(['all', 'numeric-values', 'component-constraints'])
if (!VALID_RULES.has(ruleFilter)) {
  console.error(`Unknown rule: ${ruleFilter}. Expected one of: ${Array.from(VALID_RULES).join(', ')}`)
  exit(2)
}

function getScopePrefixes() {
  const raw = process.env.SCOPE?.trim()
  if (!raw) return ['']
  return raw.split(/\s+/).filter(Boolean)
}

function inScope(filePath, prefixes) {
  return prefixes.some(prefix => prefix === '' || filePath.startsWith(prefix) || filePath === prefix.replace(/\/$/, ''))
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
  return gitDiff(['HEAD'])
}

function isCodeFile(file) {
  return /\.(?:tsx?|jsx?|vue|svelte|css)$/.test(file)
}

function isExemptNumeric(file) {
  return (
    file.endsWith('/styles/tokens.css') ||
    file.endsWith('/tokens.css') ||
    file.includes('/components/ui/') ||
    file.includes('/mock/')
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

for (const { file, line, text } of added) {
  const trimmed = text.trim()
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue

  if (checkNumeric && !isExemptNumeric(file)) {
    for (const match of text.matchAll(NUMERIC_TAILWIND_RE)) {
      errors.push(`${file}:${line} [web-token-numeric-values] Avoid arbitrary pixel/rem Tailwind value "${match[0]}"; use a design token or semantic scale.`)
    }
    for (const match of text.matchAll(INLINE_STYLE_PX_RE)) {
      errors.push(`${file}:${line} [web-token-numeric-values] Avoid hardcoded px in inline style "${match[1]}"; use a design token.`)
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
      errors.push(`${file}:${line} [web-layout-fix-on-component-constraints] Avoid arbitrary breakpoint utility (max-/min-[Npx]:); use standard breakpoints or component constraints.`)
    }
    if (INNER_WIDTH_RE.test(text)) {
      errors.push(`${file}:${line} [web-layout-fix-on-component-constraints] Avoid window.innerWidth numeric branch; use responsive hook or CSS constraints.`)
    }
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  exit(1)
}

console.log(`Web pack static rules check passed (rule=${ruleFilter}, target=${target || 'HEAD'}).`)
