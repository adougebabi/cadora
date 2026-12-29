// Runs the frontend regression tests (web/e2e/regression/*.mjs) against a preview: a few at a time, each with
// its own time limit, and reports every failure with how long each test took. The recipe's e2e-regression
// check used to run them one by one and stop at the first failure: 80 browser tests took longer than the
// check's limit on a busy space, and a verification only ever showed one failing test.
//
//   node web/e2e/run-regression.mjs <preview url> [--changed] [files...]
//
// --changed: only the tests the change can affect (select-regression.mjs), from CADORA_CHANGED_FILES (one
// path per line, set by the space for a verification); without it every test runs. The whole suite runs in
// the daily audit.
// E2E_JOBS: how many run at once (default: half the CPUs, 1 to 3). E2E_TEST_TIMEOUT: seconds per test (180).
// E2E_REPORT: a file to write the results to as JSON (the daily audit reads it).
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectRegression } from './select-regression.mjs'

const base = process.argv[2]
if (!base) {
  console.error('用法：node web/e2e/run-regression.mjs <预览地址> [测试文件…]')
  process.exit(2)
}
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const args = process.argv.slice(3)
const byChange = args.includes('--changed')
let files = args.filter((a) => a !== '--changed')
if (files.length === 0) {
  const dir = join(here, 'regression')
  files = readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort().map((f) => join(dir, f))
}
const changedEnv = process.env.CADORA_CHANGED_FILES
if (byChange && changedEnv !== undefined) {
  const total = files.length
  const changed = changedEnv.split('\n').map((f) => f.trim()).filter(Boolean)
  let picked
  try {
    picked = selectRegression(join(here, '..'), changed, files)
  } catch (e) {
    picked = { tests: files, reason: `按改动挑选出错（${e.message}），全跑` }
  }
  files = picked.tests
  console.log(`按改动挑了 ${files.length}/${total} 个回归测试：${picked.reason}（全量在每日巡检里跑）`)
  if (files.length === 0) process.exit(0)
} else if (byChange) {
  console.log('没有拿到改动列表（CADORA_CHANGED_FILES），全跑')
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
if (process.env.E2E_REPORT) {
  writeFileSync(process.env.E2E_REPORT, JSON.stringify({
    total: results.length, ms: Date.now() - started,
    failed: failed.map((r) => ({ file: r.file, timedOut: r.timedOut, output: r.out.trim().split('\n').slice(-25).join('\n') })),
  }))
}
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
