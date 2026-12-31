// Runs the frontend regression tests (web/e2e/regression/*.mjs) against a preview: a few at a time, each with
// its own time limit, and reports every failure with how long each test took. The whole suite runs in the daily
// audit, not in a task's verification (2026-12-31: there it ran out of time on nearly every task, so its result
// said nothing); a task's verification runs the tests that task leaves.
//
//   node web/e2e/run-regression.mjs <preview url> [--changed] [--shard=i/n] [files...]
//
// --changed: only the tests the change can affect (select-regression.mjs), from CADORA_CHANGED_FILES (one
// path per line, set by the space for a verification); without it every test runs.
// --shard=i/n: only every n-th of those tests, starting at the i-th. The n shards together run each test exactly once,
// so a set too large for one check's time limit can run as n commands.
// E2E_JOBS: how many run at once (default: half the CPUs, 1 to 3). E2E_TEST_TIMEOUT: seconds per test (180).
// E2E_BUDGET: seconds for the whole run; a --changed run defaults to 345, a full run has no limit. When it runs out,
// the tests still running are stopped, and those and the ones never started are named and fail the run.
// A test that fails is run once more at the end, alone: one that passes then is flaky, not failed. Both are reported.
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
const shardArg = args.find((a) => a.startsWith('--shard'))
const [shard, shards] = (shardArg?.match(/^--shard=(\d+)\/(\d+)$/)?.slice(1) ?? [shardArg ? 0 : 1, 1]).map(Number)
if (shard < 1 || shard > shards) {
  console.error(`分片参数无效「${shardArg}」：要写成 --shard=1/4，序号从 1 到总片数`)
  process.exit(2)
}
let files = args.filter((a) => a !== '--changed' && a !== shardArg)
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
if (shards > 1) {
  const total = files.length
  files = files.filter((_, i) => i % shards === shard - 1)
  console.log(`分片 ${shard}/${shards}：${files.length}/${total} 个`)
  if (files.length === 0) process.exit(0)
}
const jobs = Math.max(1, Number(process.env.E2E_JOBS) || Math.min(3, Math.floor(availableParallelism() / 2)))
const limit = (Number(process.env.E2E_TEST_TIMEOUT) || 180) * 1000
const budget = (Number(process.env.E2E_BUDGET) || (byChange ? 345 : Infinity)) * 1000
const started = Date.now()
const left = () => budget - (Date.now() - started)

function runOne(file) {
  return new Promise((resolve) => {
    const begun = Date.now()
    const allowed = Math.min(limit, left())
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
    }, allowed)
    child.on('close', (code) => {
      clearTimeout(timer)
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
      resolve({ file: relative(root, file), ok: code === 0 && !timedOut, timedOut, ms: Date.now() - begun, limit: allowed, out })
    })
  })
}

const results = []
const cut = [] // stopped by the budget, not by their own limit: they did not get to finish
let next = 0
await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
  while (next < files.length && left() > 0) {
    const r = await runOne(files[next++])
    if (r.timedOut && r.limit < limit) {
      cut.push(r.file)
      r.skipped = true
      r.out = `没跑完：整组 ${budget / 1000}s 的时限已用完\n${r.out}`
    }
    results.push(r)
    console.log(`${r.ok ? '通过' : r.timedOut ? '超时' : '失败'} ${r.file} ${(r.ms / 1000).toFixed(1)}s`)
  }
}))

const skipped = files.slice(next)
for (const file of skipped) {
  results.push({ file: relative(root, file), ok: false, skipped: true, timedOut: false, ms: 0, out: `没跑：整组 ${budget / 1000}s 的时限已用完` })
}
for (const r of results.filter((r) => !r.ok && !r.skipped)) {
  if (left() < limit) break // no time for a full second try: it stays failed
  const again = await runOne(join(root, r.file))
  console.log(`重跑 ${again.ok ? '通过（不稳定）' : '仍失败'} ${r.file} ${(again.ms / 1000).toFixed(1)}s`)
  if (again.ok) Object.assign(r, { ok: true, flaky: true })
}
const flaky = results.filter((r) => r.flaky)
const failed = results.filter((r) => !r.ok)
if (process.env.E2E_REPORT) {
  writeFileSync(process.env.E2E_REPORT, JSON.stringify({
    total: results.length, ms: Date.now() - started,
    failed: failed.filter((r) => !r.skipped).map((r) => ({ file: r.file, timedOut: r.timedOut, output: r.out.trim().split('\n').slice(-25).join('\n') })),
    flaky: flaky.map((r) => ({ file: r.file, timedOut: r.timedOut, output: r.out.trim().split('\n').slice(-25).join('\n') })),
    notRun: results.filter((r) => r.skipped).map((r) => r.file),
    tests: results.map((r) => ({ file: r.file, status: r.skipped ? 'not_run' : r.flaky ? 'flaky' : r.ok ? 'pass' : r.timedOut ? 'timeout' : 'fail', ms: r.ms })),
  }))
}
const slowest = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5)
console.log(`\n${results.length} 个回归测试，${jobs} 个并行，用时 ${((Date.now() - started) / 1000).toFixed(0)}s；最慢：` +
  slowest.map((r) => `${r.file.split('/').pop()} ${(r.ms / 1000).toFixed(0)}s`).join('、'))
for (const r of failed.filter((r) => !r.skipped)) {
  console.log(`\n=== ${r.timedOut ? `超时（超过 ${Math.round(r.limit / 1000)}s）` : '失败'}：${r.file}\n${r.out.trim().split('\n').slice(-25).join('\n')}`)
}
if (cut.length) console.log(`\n整组时限用完时还在跑、被停下的 ${cut.length} 个：${cut.join('、')}`)
if (flaky.length) console.log(`\n${flaky.length} 个不稳定（重跑通过）：${flaky.map((r) => r.file).join('、')}`)
if (skipped.length) {
  console.log(`\n整组时限 ${budget / 1000}s 用完，${skipped.length} 个没跑：${skipped.map((f) => relative(root, f)).join('、')}`)
}
if (failed.length) {
  console.log(`\n${failed.length} 个没过：${failed.map((r) => r.file).join('、')}`)
  process.exit(1)
}
