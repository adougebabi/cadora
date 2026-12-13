// T-90 unit tests for the request layer: in-flight sharing, post-write follow-up, abort, and backoff with jitter.
// Run from web/: node --test e2e/t90-request.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { backoffDelay, dedupe, markInFlightStale, requestStats, resetRequestStats } from '../src/lib/request.ts'

const later = (value, ms = 20) => new Promise((r) => setTimeout(() => r(value), ms))

test('C1: callers of the same path while it is in flight share one request', async () => {
  resetRequestStats()
  let sent = 0
  const run = () => later(++sent)
  const all = await Promise.all([dedupe('GET /a', run), dedupe('GET /a', run), dedupe('GET /a', run)])
  assert.deepEqual(all, [1, 1, 1])
  assert.equal(sent, 1)
  assert.equal(requestStats()['GET /a'].shared, 2)
  // After it returned, the next call sends a new one.
  assert.equal(await dedupe('GET /a', run), 2)
  assert.equal(requestStats()['GET /a'].overlaps, 0)
})

test('different paths do not share', async () => {
  let sent = 0
  const run = () => later(++sent)
  await Promise.all([dedupe('GET /b', run), dedupe('GET /c', run)])
  assert.equal(sent, 2)
})

test('after a write, late callers wait for the in-flight read and share one fresh read, without overlap', async () => {
  resetRequestStats()
  let sent = 0
  let active = 0
  let maxActive = 0
  const run = async () => {
    active++
    maxActive = Math.max(maxActive, active)
    const n = ++sent
    await later(null, 30)
    active--
    return n
  }
  const first = dedupe('GET /d', run)
  markInFlightStale()
  const late = [dedupe('GET /d', run), dedupe('GET /d', run)]
  assert.equal(await first, 1)
  assert.deepEqual(await Promise.all(late), [2, 2])
  assert.equal(sent, 2)
  assert.equal(maxActive, 1)
  assert.equal(requestStats()['GET /d'].overlaps, 0)
})

test('one caller aborting only stops its own wait; the request is aborted when every caller has', async () => {
  let aborted = false
  const run = (signal) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve('ok'), 40)
      signal.addEventListener('abort', () => {
        aborted = true
        clearTimeout(t)
        reject(new Error('aborted'))
      })
    })
  const a = new AbortController()
  const b = new AbortController()
  const pa = dedupe('GET /e', run, a.signal)
  const pb = dedupe('GET /e', run, b.signal)
  a.abort()
  await assert.rejects(pa)
  assert.equal(aborted, false)
  assert.equal(await pb, 'ok')

  const c = new AbortController()
  const pc = dedupe('GET /f', run, c.signal)
  c.abort()
  await assert.rejects(pc)
  assert.equal(aborted, true)
})

test('C4: backoff doubles from 1s, stays within ±20% jitter, and caps at 30s', () => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const base = Math.min(30_000, 1_000 * 2 ** attempt)
    for (let i = 0; i < 50; i++) {
      const d = backoffDelay(attempt)
      assert.ok(d >= base * 0.8 - 1 && d <= Math.min(30_000, base * 1.2) + 1, `attempt ${attempt}: ${d}`)
    }
  }
  const spread = new Set(Array.from({ length: 20 }, () => backoffDelay(2)))
  assert.ok(spread.size > 1, 'jitter spreads retries')
})
