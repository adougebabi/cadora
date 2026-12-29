// Picks the regression tests a change can affect ("改了什么回归什么"); the whole suite runs in the daily
// audit (recipe audit.regression). From the changed files to the tests:
//   changed source file → the pages whose imports reach it (web/src import graph; the page chunks in
//   lib/page-chunks.ts are where it stops) → their routes (byPath in the same file) → the tests that open one
//   of those routes (the "#/…" addresses in a test).
// Everything runs when that cannot be narrowed: a change to the app shell (what main.tsx loads without a
// page: layout, router, stores, global styles), to dependencies or build config, or a page-chunks file that
// cannot be read. A test that opens no route it can name (add "// cadora-routes: /inbox" to one that builds
// its address in a helper) runs whenever any source changed. A test that
// was changed itself, or imports a changed e2e helper, always runs.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'

const sourceExt = /\.(tsx?|jsx?|css)$/
const tryExt = ['', '.ts', '.tsx', '.js', '.jsx', '.css', '/index.ts', '/index.tsx', '/index.js']

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (sourceExt.test(name)) out.push(p)
  }
  return out
}

// imports lists [specifier, dynamic] for every import in a source file.
function imports(text) {
  const out = []
  const re = /(?:\bimport|\bexport)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|@import\s+(?:url\()?['"]([^'"]+)['"]/g
  for (const m of text.matchAll(re)) {
    if (m[1] || m[2] || m[4]) out.push([m[1] || m[2] || m[4], false])
    else if (m[3]) out.push([m[3], true])
  }
  return out
}

function resolveImport(src, from, spec) {
  let base
  if (spec.startsWith('@/')) base = join(src, spec.slice(2))
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec)
  else return null // a package
  for (const ext of tryExt) {
    const p = base + ext
    if (existsSync(p) && statSync(p).isFile()) return p
  }
  return null
}

// routeOf turns a "#/…" address in a test into path segments, "*" for an interpolated part.
function routeOf(raw) {
  const path = raw.replace(/\$\{[^}]*\}/g, '*').split('?')[0].replace(/(.)\/$/, '$1') || '/'
  return path
}

export function selectRegression(webRoot, changedFiles, tests) {
  const all = { tests, reason: '' }
  const src = join(webRoot, 'src')
  const repoRoot = dirname(webRoot)
  const changed = changedFiles.map((f) => resolve(repoRoot, f))
  const web = changed.filter((f) => f.startsWith(webRoot + '/'))
  if (web.length === 0) return { tests: [], reason: '这次改动没碰 web/' }

  const picked = new Set()
  const why = []
  const testSet = new Set(tests)
  const srcChanged = []
  for (const f of web) {
    const rel = relative(webRoot, f)
    if (testSet.has(f)) {
      picked.add(f)
      continue
    }
    if (rel.startsWith('src/')) {
      srcChanged.push(f)
      continue
    }
    if (rel.startsWith('e2e/') && rel.endsWith('.mjs')) {
      // An e2e helper: the tests that import it.
      const name = basename(rel)
      for (const t of tests) if (readFileSync(t, 'utf8').includes(name)) picked.add(t)
      continue
    }
    if (rel.startsWith('e2e/') || rel.startsWith('scripts/') || rel.endsWith('.md')) continue
    return { ...all, reason: `改了 web/${rel}（依赖、构建配置或静态文件），全跑` }
  }

  if (srcChanged.length > 0) {
    const chunksFile = join(src, 'lib', 'page-chunks.ts')
    if (!existsSync(chunksFile)) return { ...all, reason: '找不到 src/lib/page-chunks.ts，全跑' }
    const chunksText = readFileSync(chunksFile, 'utf8')
    const pageOf = {} // chunk name → page module
    for (const m of chunksText.matchAll(/(\w+)\s*:\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const p = resolveImport(src, chunksFile, m[2])
      if (p) pageOf[m[1]] = p
    }
    const routes = [] // [RegExp, chunk name]
    for (const m of chunksText.matchAll(/\[\s*\/(.+?)\/\s*,\s*['"](\w+)['"]\s*\]/g)) {
      try { routes.push([new RegExp(m[1]), m[2]]) } catch {}
    }
    if (Object.keys(pageOf).length === 0 || routes.length === 0) return { ...all, reason: '读不出页面和路由的对应，全跑' }

    // Import graph of web/src. The page chunks file only links to pages lazily: not followed.
    const edges = new Map()
    for (const f of walk(src)) {
      if (f === chunksFile) continue
      const deps = []
      for (const [spec] of imports(readFileSync(f, 'utf8'))) {
        const p = resolveImport(src, f, spec)
        if (p && p !== chunksFile) deps.push(p)
      }
      edges.set(f, deps)
    }
    const reach = (start, skip = new Set()) => {
      const seen = new Set([start])
      const stack = [start]
      while (stack.length) {
        for (const d of edges.get(stack.pop()) || []) {
          if (!seen.has(d) && !skip.has(d)) { seen.add(d); stack.push(d) }
        }
      }
      return seen
    }
    const pages = new Set(Object.values(pageOf))
    // The shell: what main.tsx loads without opening a page.
    const shell = reach(join(src, 'main.tsx'), pages)
    const shellHit = srcChanged.find((f) => shell.has(f) || f === chunksFile)
    if (shellHit) return { ...all, reason: `改了 ${relative(webRoot, shellHit)}（所有页面都用到），全跑` }

    const hitChunks = new Set()
    for (const [name, page] of Object.entries(pageOf)) {
      const r = reach(page)
      if (srcChanged.some((f) => r.has(f))) hitChunks.add(name)
    }
    const unreached = srcChanged.filter((f) => ![...hitChunks].some((n) => reach(pageOf[n]).has(f)))
    for (const t of tests) {
      const text = readFileSync(t, 'utf8')
      // "#/…" addresses must all place; a quoted "/…" path counts when it is a route (`#${path}`).
      const place = (a) => routes.find(([re]) => re.test(a.replaceAll('*', 'x')))?.[1]
      const addrs = [...text.matchAll(/#(\/[^'"`\s#]*)/g)].map((m) => routeOf(m[1]))
      const paths = [...text.matchAll(/['"`](\/[^'"`\s#]*)['"`]/g)].map((m) => routeOf(m[1]))
      // A test that builds its address in a helper can name its pages: "// cadora-routes: /inbox /p/cadora/group".
      for (const m of text.matchAll(/cadora-routes:\s*([^\n]+)/g)) paths.push(...m[1].trim().split(/\s+/).map(routeOf))
      const known = [...addrs, ...paths].map(place).filter(Boolean)
      if (known.length === 0 || addrs.some((a) => !place(a))) {
        picked.add(t) // opens an address it cannot place: run it whenever source changed
      } else if (known.some((n) => hitChunks.has(n))) {
        picked.add(t)
      }
    }
    why.push(hitChunks.size ? `改动影响的页面：${[...hitChunks].join('、')}` : '改动没有影响任何页面')
    if (unreached.length) why.push(`没有页面用到：${unreached.map((f) => relative(webRoot, f)).join('、')}`)
  }
  return { tests: tests.filter((t) => picked.has(t)), reason: why.join('；') || '只跑改到的测试' }
}
