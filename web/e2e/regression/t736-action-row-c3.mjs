// cadora: T-736 C3
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(`<!doctype html><main><article class="card"><footer class="action-row" style="display:flex;gap:8px;width:60px"><button style="white-space:nowrap">Approve</button><button style="white-space:nowrap">Reject</button></footer></article></main>`)
})
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})

try {
  const target = `http://127.0.0.1:${server.address().port}/broken`
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['web/scripts/check-action-row-layout.mjs', 'origin/dev'], {
      env: { ...process.env, BASE_URL: target },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    child.once('error', reject)
    child.once('close', code => resolve({ code, output }))
  })
  assert.notEqual(result.code, 0, `expected layout violations:\n${result.output}`)
  assert.match(result.output, /page=http:\/\/127\.0\.0\.1:[0-9]+\/broken/)
  assert.match(result.output, /element=footer\.action-row/)
  assert.match(result.output, /containerWidth=[0-9.]+px, buttonsTotalWidth=[0-9.]+px/)
} finally {
  await new Promise(resolve => server.close(resolve))
}
