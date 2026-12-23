// cadora: T-736 C2
// cadora: T-736 C3
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const html = (broken) => `<!doctype html><html><body><main><article class="card"><footer class="action-row" style="${broken ? 'width:60px' : 'width:360px'};display:flex;gap:8px"><button style="white-space:nowrap">Approve</button><button style="white-space:nowrap">Reject</button></footer></article></main></body></html>`

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(html(req.url === '/broken'))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

function run(url, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['web/scripts/check-action-row-layout.mjs', url], {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    child.on('error', reject)
    child.on('close', code => resolve({ code, output }))
  })
}

try {
  const passing = await run(base)
  assert.equal(passing.code, 0, `expected clean page to pass:\n${passing.output}`)
  assert.match(passing.output, /passed across viewports \[375, 768, 1024, 1280, 1440\]/)

  const failing = await run(`${base}/broken`)
  assert.notEqual(failing.code, 0, `expected broken page to fail:\n${failing.output}`)
  assert.match(failing.output, /page=http:\/\/127\.0\.0\.1:[0-9]+\/broken/)
  assert.match(failing.output, /element=footer\.action-row/)
  assert.match(failing.output, /containerWidth=[0-9.]+px, buttonsTotalWidth=[0-9.]+px/)

  const branch = await run('origin/dev', { BASE_URL: base })
  assert.equal(branch.code, 0, `branch reference should use BASE_URL:\n${branch.output}`)
  assert.match(branch.output, /source: BASE_URL/)
} finally {
  await new Promise(resolve => server.close(resolve))
}
