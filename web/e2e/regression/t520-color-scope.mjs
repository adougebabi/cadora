// cadora: T-520 C7
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'cadora-t520-scope-'))
const listing = join(temp, 'tracked-artifacts')
const fd = openSync(listing, 'w')
try {
  execFileSync('git', ['ls-files', '--', 'artifacts/'], { cwd: repo, stdio: ['ignore', fd, 'inherit'] })
  assert.equal(readFileSync(listing, 'utf8'), '', 'Task artifacts must stay outside the repository')
} finally {
  closeSync(fd)
  rmSync(temp, { recursive: true, force: true })
}

const css = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
const darkRules = [...css.matchAll(/(?:^|\n)\s*(?:html)?\.dark\s*\{([^{}]*)\}/g)]
assert.ok(darkRules.length, 'Expected dark theme rules in tokens.css')
const colourValue = /^(?:#[\da-f]{3,8}$|(?:oklch|color-mix|var|rgb|hsl)\()/i
const geometryToken = /^--ui-(?:radius-|space-|card-w-|control-h|text-|empty-icon$|focus-width$)/
for (const [, body] of darkRules) {
  for (const declaration of body.split(';').map(line => line.trim()).filter(Boolean)) {
    const [property, value] = declaration.split(':').map(part => part.trim())
    if (property === 'color-scheme') continue
    assert.ok(property.startsWith('--ui-') && !geometryToken.test(property) && colourValue.test(value),
      `Unexpected dark theme declaration ${declaration}`)
  }
}
