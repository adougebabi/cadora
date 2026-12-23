// cadora: T-736 C2
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(`<!doctype html><main><article class="card"><footer class="action-row" style="display:flex;gap:8px;width:360px"><button style="white-space:nowrap">Approve</button><button style="white-space:nowrap">Reject</button></footer></article></main>`)
})
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})

try {
  const target = `http://127.0.0.1:${server.address().port}/`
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
  assert.equal(result.code, 0, `expected no violations across five viewports:\n${result.output}`)
  assert.match(result.output, /source: BASE_URL/)
  assert.match(result.output, /passed across viewports \[375, 768, 1024, 1280, 1440\]/)
} finally {
  await new Promise(resolve => server.close(resolve))
}
