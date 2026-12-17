import { readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = fileURLToPath(new URL('..', import.meta.url))
const source = join(web, 'src')
const tokens = join(source, 'styles', 'tokens.css')
const extensions = new Set(['.css', '.ts', '.tsx', '.html', '.js', '.jsx'])
// Tailwind arbitrary values can use an underscore as a space after a colour.
const semanticHex = /#(?:4f46e5|06b6d4|059669|f59e0b|ef4444|a8202a|10b981|6ee7b7|fcd34d|fca5a5)(?:[\da-f]{2})?(?![\da-f])/gi
const themeColors = new Set([
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted',
  'muted-foreground', 'accent', 'accent-foreground', 'border', 'input', 'ring', 'toolbar',
  'success', 'success-foreground', 'warning', 'warning-foreground', 'destructive',
  'destructive-foreground', 'info', 'info-foreground', 'icon-hover',
  'thinking-shimmer-base', 'thinking-shimmer-peak',
])
const themeColorGroup = /^(?:color-|sidebar(?:-|$)|pill-(?:success|warning)-|chart-|role-)/
const alias = /^var\(\s*(--ui-[\w-]+)\s*\)$/
const errors = []

function withoutComments(contents) {
  return contents.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
}

const tokenNames = new Set(
  Array.from(withoutComments(readFileSync(tokens, 'utf8')).matchAll(/(--ui-[\w-]+)\s*:/g), match => match[1]),
)

function report(file, contents, offset, message) {
  const line = contents.slice(0, offset).split('\n').length
  errors.push(`${relative(web, file)}:${line} ${message}`)
}

function scan(file) {
  if (!extensions.has(extname(file))) return
  const contents = readFileSync(file, 'utf8')

  if (file !== tokens) {
    for (const match of contents.matchAll(semanticHex)) {
      report(file, contents, match.index, `Use a UI token instead of ${match[0]}`)
    }
  }

  // Check stylesheet declarations and Tailwind arbitrary properties (including local theme overrides).
  const code = withoutComments(contents)
  const declarations = /\.(?:css|html)$/.test(file)
    ? /--([\w-]+)\s*:\s*([^;}"']*)(?=[;}"']|$)/g
    : /\[--([\w-]+):([^\]]*)\]|(["'])--([\w-]+)\3\s*:\s*(["'`])([^"'`]*)\5/g
  for (const match of code.matchAll(declarations)) {
    const name = match[1] ?? match[4]
    if (!themeColors.has(name) && !themeColorGroup.test(name)) continue
    const value = (match[2] ?? match[6]).trim()
    const target = alias.exec(value)?.[1]
    if (!tokenNames.has(target)) report(file, contents, match.index, `--${name} must be an alias using var(--ui-…) with a token declared in tokens.css`)
  }
}

function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (entry.isFile()) scan(path)
  }
}

walk(source)
scan(join(web, 'index.html'))
scan(join(web, 'demo.html'))
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('UI color tokens check passed.')
}
