// cadora: T-1005 C1 C2 — css-boundaries covers index.css and the shared sheets it imports.
// Each case commits a minimal diff on top of the real global stylesheets in a throwaway repository and
// runs the checker the way CI does (base ref, all rules).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const checker = fileURLToPath(new URL('./check-web-rules.mjs', import.meta.url))
const src = fileURLToPath(new URL('../src', import.meta.url))
const INDEX = 'web/src/index.css'
const SHELL = 'web/src/styles/iris-shell.css'
const BUTTON = 'web/src/components/ui/button.css'
const CARD = 'web/src/components/demo/demo-card.css'
const RULE = '\n.demo-card { color: var(--ui-ink-1); }\n'

const repo = mkdtempSync(join(tmpdir(), 'css-boundaries-'))
after(() => rmSync(repo, { recursive: true, force: true }))

const env = { ...process.env }
for (const name of Object.keys(env)) if (name.startsWith('GIT_') || name === 'SCOPE') delete env[name]
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, stdio: 'pipe' })

git('init', '-q')
for (const path of ['index.css', 'styles', 'components/ui/button.css']) {
  cpSync(join(src, path), join(repo, 'web/src', path), { recursive: true })
}
mkdirSync(join(repo, 'web/src/pages'))
git('add', '-A')
git('commit', '-qm', 'base')
git('tag', 'base')

const append = (file, css) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  appendFileSync(join(repo, file), css)
}
const edit = (file, change) => {
  const before = readFileSync(join(repo, file), 'utf8')
  const next = change(before)
  assert.notEqual(next, before, `sample did not change ${file}`)
  writeFileSync(join(repo, file), next)
}

function check(change, { commit = true } = {}) {
  git('reset', '-q', '--hard', 'base')
  git('clean', '-qfd')
  mkdirSync(join(repo, 'web/src/pages'), { recursive: true })
  change()
  if (commit) {
    git('add', '-A')
    git('commit', '-qm', 'sample')
  }
  const run = spawnSync(process.execPath, [checker, ...(commit ? ['base'] : [])], { cwd: repo, env, encoding: 'utf8' })
  return { code: run.status, lines: run.stderr.split('\n').filter(Boolean) }
}
const passes = (change) => assert.deepEqual(check(change), { code: 0, lines: [] })
const blocks = (change, ...files) => {
  const { code, lines } = check(change)
  assert.equal(code, 1)
  assert.deepEqual(lines.map(line => line.split(':')[0]).sort(), [...files].sort(), lines.join('\n'))
  assert.ok(lines.every(line => line.includes('[css-boundaries]')), lines.join('\n'))
}

test('C1: the same new component selector is reported in index.css and in iris-shell.css', () => {
  blocks(() => append(INDEX, RULE), INDEX)
  blocks(() => append(SHELL, RULE), SHELL)
  blocks(() => { append(INDEX, RULE); append(SHELL, RULE) }, INDEX, SHELL)
})

test('C1: uncommitted changes are checked too', () => {
  const { code, lines } = check(() => append(SHELL, RULE), { commit: false })
  assert.equal(code, 1)
  assert.match(lines[0], /iris-shell\.css:\d+ \[css-boundaries\]/)
})

test('C1: the reported line is the line of the selector', () => {
  const { lines } = check(() => edit(SHELL, css => `/* a\n b */\n.no-scrollbar,\n.demo-card { color: var(--ui-ink-1); }\n${css}`))
  assert.equal(lines.length, 1)
  assert.ok(lines[0].startsWith(`${SHELL}:4 `), lines[0])
})

test('C1: wrapped, combined and nested spellings do not get past the check', () => {
  const samples = [
    '@media (width < 48rem) { .demo-card { color: var(--ui-ink-1); } }',
    ':root .demo-card { color: var(--ui-ink-1); }',
    'main:has(.demo-card) { color: var(--ui-ink-1); }',
    '.dark { .demo-card { color: var(--ui-ink-1); } }',
    '[data-demo-card] { color: var(--ui-ink-1); }',
    '[class~="demo-card"] { color: var(--ui-ink-1); }',
    '#demo-card { color: var(--ui-ink-1); }',
    '@utility demo-card { color: var(--ui-ink-1); }',
    '@scope (.demo-card) { color: var(--ui-ink-1); }',
  ]
  const start = readFileSync(join(src, 'styles/iris-shell.css'), 'utf8').split('\n').length
  const { code, lines } = check(() => append(SHELL, samples.join('\n')))
  assert.equal(code, 1)
  // One sample per line, and each line is reported exactly once.
  assert.deepEqual(lines.map(line => line.split(' ')[0]).sort(), samples.map((_, n) => `${SHELL}:${start + n}`).sort(), lines.join('\n'))
})

test('C1: another rule for an existing component selector is new; a component sheet cannot be made global', () => {
  blocks(() => append(SHELL, '\n.iris-sheet-row:last-child { color: var(--ui-ink-1); }\n'), SHELL)
  blocks(() => {
    append(CARD, RULE)
    edit(INDEX, css => css.replace('@import "./styles/motion.css";', '$&\n@import "./components/demo/demo-card.css";'))
  }, CARD)
})

test('C2: the same selector passes in a stylesheet imported by its component', () => {
  passes(() => {
    append(CARD, RULE)
    append('web/src/components/demo/demo-card.tsx', "import './demo-card.css'\n")
  })
})

test('C2: theme variables, base rules and listed shared rules pass in global sheets', () => {
  for (const file of [INDEX, SHELL]) {
    passes(() => append(file, `
:root { --demo-gap: var(--ui-space-8); }
.dark { --demo-gap: var(--ui-space-12); }
@theme inline { --color-demo: var(--ui-ink-1); }
@layer base { a[href]:focus-visible, [role=tab] { color: var(--ui-ink-1); } }
@keyframes demo-in { from { opacity: 0; } 50.5% { opacity: .5; } }
.no-scrollbar, .filter-row > * { min-width: 0; }
[data-surface=card]:is([data-disabled]) { color: var(--ui-ink-2); }
`))
  }
})

test('C2: button.css takes button rules only', () => {
  passes(() => append(BUTTON, '\n[data-button-variant="demo"] { color: var(--ui-ink-1); }\n'))
  blocks(() => append(BUTTON, RULE), BUTTON)
})

test('C2: existing rules can be edited, moved between global sheets and removed', () => {
  passes(() => edit(SHELL, css => css.replace('.iris-stepper {\n  display: flex;', '.iris-stepper\n{\n  display: grid;')))
  const moved = '.automation-label { font-size'
  passes(() => {
    const rule = readFileSync(join(repo, SHELL), 'utf8').split('\n').find(line => line.startsWith(moved))
    edit(SHELL, css => css.replace(`${rule}\n`, ''))
    append(INDEX, `\n${rule}\n`)
  })
  passes(() => edit(INDEX, css => css.replace('@import "./styles/iris-chat.css";\n', '')))
})
