// node --test web/e2e/select-regression.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { selectRegression } from './select-regression.mjs'

// A small app: a shell (main → layout), two pages sharing a card, one page with its own widget.
function app() {
  const repo = mkdtempSync(join(tmpdir(), 'sel-'))
  const web = join(repo, 'web')
  const put = (p, text) => { mkdirSync(dirname(join(web, p)), { recursive: true }); writeFileSync(join(web, p), text) }
  put('src/main.tsx', "import './index.css'\nimport { pageChunks } from '@/lib/page-chunks'\nimport { Shell } from '@/components/layout'\n")
  put('src/index.css', 'body{}')
  put('src/components/layout/index.tsx', "export { Shell } from './shell'\n")
  put('src/components/layout/shell.tsx', 'export const Shell = 1\n')
  put('src/lib/page-chunks.ts', `export const pageChunks = {
  inbox: () => import('@/pages/inbox'),
  space: () => import('@/pages/space'),
}
const byPath = [
  [/^\\/inbox$/, 'inbox'],
  [/^\\/spaces$/, 'space'],
]
`)
  put('src/pages/inbox.tsx', "import { Card } from '../components/card'\n")
  put('src/pages/space.tsx', "import { Card } from '@/components/card'\nimport { Slots } from './space/slots'\n")
  put('src/pages/space/slots.tsx', 'export const Slots = 1\n')
  put('src/components/card.tsx', 'export const Card = 1\n')
  put('src/components/unused.tsx', 'export const U = 1\n')
  const tests = {
    inbox: "await page.goto(`${base}/#/inbox?x=1`)\n",
    spaces: "await page.goto(`${base}/demo.html#/spaces`)\n",
    helper: "import { open } from '../helpers.mjs'\nawait open(page)\n",
    named: "// cadora-routes: /spaces\nimport { open } from '../other.mjs'\n",
    path: "const path = '/inbox'\nawait page.goto(`${base}/#${path}`)\n",
  }
  const files = {}
  for (const [name, text] of Object.entries(tests)) {
    put(`e2e/regression/${name}.mjs`, text)
    files[name] = join(web, 'e2e/regression', `${name}.mjs`)
  }
  put('e2e/helpers.mjs', 'export async function open() {}\n')
  return { web, files, all: Object.values(files) }
}

const names = (r, files) => Object.entries(files).filter(([, f]) => r.tests.includes(f)).map(([n]) => n).sort()

test('a page-only change runs the tests of that page and those that cannot be placed', () => {
  const { web, files, all } = app()
  assert.deepEqual(names(selectRegression(web, ['web/src/pages/space/slots.tsx'], all), files), ['helper', 'named', 'spaces'])
})

test('a component two pages use runs both pages', () => {
  const { web, files, all } = app()
  assert.deepEqual(names(selectRegression(web, ['web/src/components/card.tsx'], all), files), ['helper', 'inbox', 'named', 'path', 'spaces'])
})

test('the shell, global styles, dependencies and the page table run everything', () => {
  const { web, all } = app()
  for (const f of ['web/src/components/layout/shell.tsx', 'web/src/index.css', 'web/package.json', 'web/src/lib/page-chunks.ts']) {
    const r = selectRegression(web, [f], all)
    assert.equal(r.tests.length, all.length, `${f}: ${r.reason}`)
  }
})

test('a changed test or e2e helper runs only what uses it; no web change runs nothing', () => {
  const { web, files, all } = app()
  assert.deepEqual(names(selectRegression(web, ['web/e2e/regression/inbox.mjs'], all), files), ['inbox'])
  assert.deepEqual(names(selectRegression(web, ['web/e2e/helpers.mjs'], all), files), ['helper'])
  assert.deepEqual(selectRegression(web, ['internal/store/x.go', 'README.md'], all).tests, [])
  assert.deepEqual(selectRegression(web, ['web/scripts/lint.mjs', 'web/README.md'], all).tests, [])
})

test('a source file no page uses runs only the tests that cannot be placed', () => {
  const { web, files, all } = app()
  const r = selectRegression(web, ['web/src/components/unused.tsx'], all)
  assert.deepEqual(names(r, files), ['helper'])
  assert.match(r.reason, /没有页面用到/)
})
