// cadora: T-725 C1
// cadora: T-725 C3
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import http from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')
const scriptPath = resolve(repoRoot, 'web/scripts/check-action-row-layout.mjs')
const previewUrl = process.argv[2]?.trim()

const VIOLATION_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  body { margin: 0; font-family: sans-serif; font-size: 14px; line-height: 20px; }
  .card { width: 600px; border: 1px solid #ccc; padding: 12px; margin: 12px; }
  .collapsed-row { width: 0; overflow: hidden; display: flex; }
  .wrap-btn { width: 40px; white-space: normal; line-height: 16px; padding: 4px; }
  .narrow-row { width: 140px; display: flex; flex-wrap: wrap; gap: 8px; }
  .wide-btn { width: 90px; white-space: nowrap; }
</style></head>
<body>
  <article class="card">
    <div class="collapsed-row" data-pattern-action-row="end"><button type="button">确认</button></div>
  </article>
  <article class="card">
    <div data-pattern-action-row="end"><button type="button" class="wrap-btn">很长很长的确认按钮文案</button></div>
  </article>
  <article class="card">
    <div class="narrow-row" data-pattern-action-row="end">
      <button type="button" class="wide-btn">取消操作</button>
      <button type="button" class="wide-btn">确认提交</button>
    </div>
  </article>
</body>
</html>`

function runCheck(args, env = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: repoRoot,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      rejectRun(new Error(`check-action-row-layout timed out\n${stdout}\n${stderr}`))
    }, 120000)
    child.on('error', err => {
      clearTimeout(timer)
      rejectRun(err)
    })
    child.on('close', status => {
      clearTimeout(timer)
      resolveRun({ status, stdout, stderr })
    })
  })
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(VIOLATION_HTML)
})

await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const { port } = server.address()
const fixtureUrl = `http://127.0.0.1:${port}/violation`

try {
  // C1: Violation fixture must exit non-zero and print page, element, viewport, and measured values.
  const bad = await runCheck([fixtureUrl])
  assert.notEqual(bad.status, 0, `Expected non-zero exit for violation fixture, got ${bad.status}\n${bad.stdout}\n${bad.stderr}`)
  const badOutput = `${bad.stdout}\n${bad.stderr}`
  for (const vp of ['375px', '768px', '1024px', '1280px', '1440px']) {
    assert.ok(badOutput.includes(vp), `Expected violation output to include viewport ${vp}:\n${badOutput}`)
  }
  assert.ok(badOutput.includes(fixtureUrl), `Expected violation output to include page URL:\n${badOutput}`)
  assert.ok(badOutput.includes('containerWidth='), `Expected containerWidth measurement:\n${badOutput}`)
  assert.ok(badOutput.includes('ratio='), `Expected text-height/line-height ratio measurement:\n${badOutput}`)
  assert.ok(badOutput.includes('spread='), `Expected multiline spread measurement:\n${badOutput}`)

  // C1: Preview URL must pass with exit code 0.
  assert.ok(previewUrl, 'Expected preview URL in process.argv[2]')
  const previewRun = await runCheck([previewUrl])
  assert.equal(
    previewRun.status,
    0,
    `Expected exit 0 for preview URL ${previewUrl}, got ${previewRun.status}\n${previewRun.stdout}\n${previewRun.stderr}`,
  )

  // C3 applies to the original T-725 delivery, regardless of which branch runs this regression.
  const delivery = '23f616bc'
  const diffRaw = execFileSync('git', ['diff', '--name-status', `${delivery}^`, delivery], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim()
  const entries = diffRaw ? diffRaw.split('\n').map(line => line.split('\t')) : []
  const expectedFiles = new Set([
    'web/scripts/check-action-row-layout.mjs',
    'web/e2e/regression/t725-action-row-layout.mjs',
  ])
  assert.equal(entries.length, 2, `Expected exactly 2 added files in git diff, got:\n${diffRaw}`)
  for (const [status, file] of entries) {
    assert.equal(status, 'A', `Expected added file status 'A' for ${file}, got '${status}'`)
    assert.ok(expectedFiles.has(file), `Unexpected file in diff: ${file}`)
    assert.ok(!file.startsWith('web/src/'), `web/src must have zero changes, found ${file}`)
  }
} finally {
  server.close()
}
