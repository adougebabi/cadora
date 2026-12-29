// Runs the frontend regression tests (web/e2e/regression/*.mjs) against a preview: a few at a time, each with
// its own time limit, and reports every failure with how long each test took. The recipe's e2e-regression
// check used to run them one by one and stop at the first failure: 80 browser tests took longer than the
// check's limit on a busy space, and a verification only ever showed one failing test.
//
//   node web/e2e/run-regression.mjs <preview url> [files...]
//
// E2E_JOBS: how many run at once (default: half the CPUs, 1 to 3). E2E_TEST_TIMEOUT: seconds per test (180).
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = process.argv[2]
if (!base) {
  console.error('用法：node web/e2e/run-regression.mjs <预览地址> [测试文件…]')
  process.exit(2)
}
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
let files = process.argv.slice(3)
if (files.length === 0) {
  const dir = join(here, 'regression')
  files = readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort().map((f) => join(dir, f))
}
const jobs = Math.max(1, Number(process.env.E2E_JOBS) || Math.min(3, Math.floor(availableParallelism() / 2)))
const limit = (Number(process.env.E2E_TEST_TIMEOUT) || 180) * 1000

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now()
    // Its own process group, so a test that leaves a browser behind is stopped with it.
    const child = spawn(process.execPath, [file, base], { cwd: root, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    const keep = (b) => { out = (out + b).slice(-4000) }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }, limit)
    child.on('close', (code) => {
      clearTimeout(timer)
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
      resolve({ file: relative(root, file), ok: code === 0 && !timedOut, timedOut, ms: Date.now() - started, out })
    })
  })
}

const started = Date.now()
const results = []
let next = 0
await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
  while (next < files.length) {
    const r = await runOne(files[next++])
    results.push(r)
    console.log(`${r.ok ? '通过' : r.timedOut ? '超时' : '失败'} ${r.file} ${(r.ms / 1000).toFixed(1)}s`)
  }
}))

const failed = results.filter((r) => !r.ok)
const slowest = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5)
console.log(`\n${results.length} 个回归测试，${jobs} 个并行，用时 ${((Date.now() - started) / 1000).toFixed(0)}s；最慢：` +
  slowest.map((r) => `${r.file.split('/').pop()} ${(r.ms / 1000).toFixed(0)}s`).join('、'))
for (const r of failed) {
  console.log(`\n=== ${r.timedOut ? `超时（超过 ${limit / 1000}s）` : '失败'}：${r.file}\n${r.out.trim().split('\n').slice(-25).join('\n')}`)
}
if (failed.length) {
  console.log(`\n${failed.length} 个没过：${failed.map((r) => r.file).join('、')}`)
  process.exit(1)
}
