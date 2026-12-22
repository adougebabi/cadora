// cadora: T-725 C1
// cadora: T-725 C3
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')
const scriptPath = resolve(repoRoot, 'web/scripts/check-action-row-layout.mjs')

const VIOLATION_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  body { margin: 0; font-family: sans-serif; font-size: 14px; line-height: 20px; }
  .card { border: 1px solid #ccc; padding: 12px; margin: 12px; }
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

const CLEAN_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  body { margin: 0; font-family: sans-serif; font-size: 14px; line-height: 20px; }
  header { width: 80px; display: flex; flex-wrap: wrap; }
  .card { border: 1px solid #ccc; padding: 12px; margin: 12px; }
  .action-row { display: flex; gap: 8px; width: 100%; }
  button { height: 40px; padding: 0 12px; white-space: nowrap; line-height: 16px; }
</style></head>
<body>
  <header>
    <button type="button">导航一</button>
    <button type="button">导航二</button>
  </header>
  <article class="card">
    <h3>合法卡片</h3>
    <div class="action-row" data-pattern-action-row="end">
      <button type="button">取消</button>
      <button type="button">确认</button>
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
  res.end(req.url === '/violation' ? VIOLATION_HTML : CLEAN_HTML)
})

await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const { port } = server.address()
const baseFixture = `http://127.0.0.1:${port}`

try {
  // C1: Violation fixture fails with non-zero exit code and reports page, element, viewport, and measured values.
  const bad = await runCheck([`${baseFixture}/violation`])
  assert.notEqual(bad.status, 0, `Expected non-zero exit for violation fixture, got ${bad.status}\n${bad.stdout}\n${bad.stderr}`)
  const badOutput = `${bad.stdout}\n${bad.stderr}`
  for (const vp of ['375px', '768px', '1024px', '1280px', '1440px']) {
    assert.ok(badOutput.includes(vp), `Expected violation output to include viewport ${vp}:\n${badOutput}`)
  }
  assert.ok(badOutput.includes(`${baseFixture}/violation`), `Expected violation output to include page URL:\n${badOutput}`)
  assert.ok(badOutput.includes('containerWidth='), `Expected containerWidth measurement:\n${badOutput}`)
  assert.ok(badOutput.includes('ratio='), `Expected text-height/line-height ratio measurement:\n${badOutput}`)
  assert.ok(badOutput.includes('spread='), `Expected multiline spread measurement:\n${badOutput}`)

  // C1/C2: Clean fixture (via BASE_URL env var) exits 0 and ignores out-of-scope header buttons.
  const good = await runCheck([], { BASE_URL: `${baseFixture}/clean` })
  assert.equal(good.status, 0, `Expected exit 0 for clean fixture, got ${good.status}\n${good.stdout}\n${good.stderr}`)

  // C1: When preview URL is supplied, verify script runs against it across all 5 viewports.
  const previewUrl = process.argv[2]?.trim()
  if (previewUrl) {
    const previewRun = await runCheck([previewUrl])
    const previewOut = `${previewRun.stdout}\n${previewRun.stderr}`
    if (previewRun.status !== 0) {
      assert.ok(previewOut.includes('page=') && previewOut.includes('element='), `Expected structured violation output:\n${previewOut}`)
    }
  }

  // C3 (guard): check script is standalone under web/scripts and does not import web/src/.
  const scriptSource = readFileSync(scriptPath, 'utf8')
  assert.ok(!scriptSource.includes('../src/'), 'Check script must remain standalone without importing web/src/')
} finally {
  server.close()
}
