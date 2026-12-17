// cadora: T-520 C2
// cadora: T-520 C6
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const web = fileURLToPath(new URL('../../', import.meta.url))
const checker = 'scripts/check-ui-tokens.mjs'

function setup(t) {
  const fixture = mkdtempSync(join(tmpdir(), 'cadora-t520-'))
  t.after(() => rmSync(fixture, { recursive: true, force: true }))
  mkdirSync(join(fixture, 'src/styles'), { recursive: true })
  mkdirSync(join(fixture, 'scripts'))
  copyFileSync(join(web, checker), join(fixture, checker))
  writeFileSync(join(fixture, 'src/styles/tokens.css'), ':root { --ui-primary: #4f46e5; }')
  writeFileSync(join(fixture, 'index.html'), '')
  writeFileSync(join(fixture, 'demo.html'), '')

  const output = join(fixture, 'diagnostics')
  function check(directory = fixture) {
    const fd = openSync(output, 'w')
    try {
      const result = spawnSync(process.execPath, [checker], { cwd: directory, stdio: ['ignore', 'ignore', fd] })
      if (result.error) throw result.error
      return { status: result.status, stderr: readFileSync(output, 'utf8') }
    } finally {
      closeSync(fd)
    }
  }
  return { fixture, check }
}

test('C2 checks repository sources and rejects semantic literals in each source format', t => {
  const { fixture, check } = setup(t)
  const source = check(web)
  assert.equal(source.status, 0, source.stderr)

  const literals = [
    ['demo.ts', "export const color = '#4F46E5'"],
    ['button.tsx', '<button className="shadow-[0_0_#06B6D4_inset]" />'],
    ['demo.css', '.warning { color: #F59E0B; }'],
    ['demo.html', '<p style="color: #EF4444">Error</p>'],
  ]
  for (const [name, contents] of literals) {
    const file = join(fixture, 'src', name)
    writeFileSync(file, contents)
    const result = check()
    assert.equal(result.status, 1, `Expected a semantic colour diagnostic for ${name}`)
    assert.ok(result.stderr.includes(`src/${name}:1 Use a UI token instead of #`), result.stderr)
    rmSync(file)
  }
})

test('C6 accepts declared UI aliases and rejects independent legacy colours', t => {
  const { fixture, check } = setup(t)
  const css = join(fixture, 'src/theme.css')
  const tsx = join(fixture, 'src/button.tsx')
  writeFileSync(css, ':root { --primary: var(--ui-primary); }')
  const valid = check()
  assert.equal(valid.status, 0, valid.stderr)

  for (const value of ['rgb(10 20 30)', 'var(--ui-missing)', 'var(--ui-primary, red)']) {
    writeFileSync(css, `:root { --primary: ${value}; }`)
    const result = check()
    assert.equal(result.status, 1, `Expected an alias diagnostic for ${value}`)
    assert.match(result.stderr, /src\/theme\.css:1 --primary must be an alias/)
  }
  writeFileSync(css, ':root { --primary: var(--ui-primary); }')
  writeFileSync(tsx, '<button style={{ "--primary": `red` }} />')
  const inline = check()
  assert.equal(inline.status, 1)
  assert.match(inline.stderr, /src\/button\.tsx:1 --primary must be an alias/)

  rmSync(tsx)
  writeFileSync(join(fixture, 'demo.html'), '<body style="--primary: var(--ui-primary)"></body>')
  const html = check()
  assert.equal(html.status, 0, html.stderr)
})
