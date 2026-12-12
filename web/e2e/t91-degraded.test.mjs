// T-91 unit tests for degraded state tracking, single-episode dedup, auto-recovery, and retry backoff.
// Run from web/: node --test e2e/t91-degraded.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import {
  DegradedTracker,
  backoffDelay,
  isDegradedError,
  isTrackedDegradedQuery,
} from '../src/lib/degraded.ts'

function createFakeClock(start = 1_000) {
  let current = start
  let nextId = 1
  const timers = new Map()
  return {
    now: () => current,
    setTimeoutFn(fn, ms) {
      const id = nextId++
      timers.set(id, { at: current + Math.max(0, ms), fn })
      return id
    },
    clearTimeoutFn(id) {
      timers.delete(id)
    },
    async advance(ms) {
      const target = current + ms
      while (true) {
        let earliest = null
        for (const [id, entry] of timers.entries()) {
          if (entry.at <= target && (!earliest || entry.at < earliest.entry.at)) {
            earliest = { id, entry }
          }
        }
        if (!earliest) break
        timers.delete(earliest.id)
        current = earliest.entry.at
        earliest.entry.fn()
        await Promise.resolve()
        await Promise.resolve()
      }
      current = target
    },
  }
}

function createLiveBus(initial = true) {
  let live = initial
  const listeners = new Set()
  return {
    getLive: () => live,
    subscribeLive(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    setLive(next) {
      live = next
      for (const fn of listeners) fn(live)
    },
  }
}

test('backoffDelay doubles per attempt and caps at maxMs', () => {
  assert.equal(backoffDelay(1, 2_000, 30_000), 2_000)
  assert.equal(backoffDelay(2, 2_000, 30_000), 4_000)
  assert.equal(backoffDelay(3, 2_000, 30_000), 8_000)
  assert.equal(backoffDelay(4, 2_000, 30_000), 16_000)
  assert.equal(backoffDelay(5, 2_000, 30_000), 30_000)
  assert.equal(backoffDelay(8, 2_000, 30_000), 30_000)
})

test('isDegradedError classifies timeouts, disconnects, 408/429/5xx as degraded and ignores 401/404', () => {
  assert.equal(isDegradedError(new TypeError('Failed to fetch')), true)
  assert.equal(isDegradedError(new Error('ERR_INSUFFICIENT_RESOURCES')), true)
  assert.equal(isDegradedError({ status: 503, message: 'Unavailable' }), true)
  assert.equal(isDegradedError({ status: 408, message: 'Timeout' }), true)
  assert.equal(isDegradedError({ status: 429, message: 'Too Many Requests' }), true)
  assert.equal(isDegradedError({ status: 401, message: 'Unauthorized' }), false)
  assert.equal(isDegradedError({ status: 404, message: 'Not Found' }), false)
  assert.equal(isDegradedError({ status: 422, message: 'Invalid' }), false)
  assert.equal(isDegradedError(null), false)
})

test('isTrackedDegradedQuery skips inactive queries and quota probes, tracks active failures & overview failures', () => {
  const err = new Error('network down')
  assert.equal(
    isTrackedDegradedQuery({ queryKey: ['conversations'], state: { status: 'error', error: err }, getObserversCount: () => 0 }),
    false,
  )
  assert.equal(
    isTrackedDegradedQuery({ queryKey: ['quota', 'bot', 'b1', '5h'], state: { status: 'error', error: err }, getObserversCount: () => 1 }),
    false,
  )
  assert.equal(
    isTrackedDegradedQuery({ queryKey: ['conversations'], state: { status: 'error', error: err }, getObserversCount: () => 1 }),
    true,
  )
  assert.equal(
    isTrackedDegradedQuery({
      queryKey: ['overview', 'cc'],
      state: { status: 'success', error: null, data: { data: {}, failures: 2 } },
      getObserversCount: () => 1,
    }),
    true,
  )
  assert.equal(
    isTrackedDegradedQuery({
      queryKey: ['overview', 'cc'],
      state: { status: 'success', error: null, data: { data: {}, failures: 0 } },
      getObserversCount: () => 1,
    }),
    false,
  )
})

test('C1/C2/C3: detects failure once across multiple queries, keeps collapsed during same episode, auto-recovers', async () => {
  const clock = createFakeClock()
  const bus = createLiveBus(true)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let convFail = false
  let botsFail = false
  let convCalls = 0

  const convObs = new QueryObserver(qc, {
    queryKey: ['conversations'],
    queryFn: async () => {
      convCalls += 1
      if (convFail) throw new TypeError('Failed to fetch')
      return [{ id: 'inbox', kind: 'inbox', title: '收件箱', unread: 0 }]
    },
  })
  const botsObs = new QueryObserver(qc, {
    queryKey: ['bots'],
    queryFn: async () => {
      if (botsFail) throw new TypeError('Failed to fetch')
      return []
    },
  })
  const unsubConv = convObs.subscribe(() => {})
  const unsubBots = botsObs.subscribe(() => {})
  await Promise.all([convObs.refetch(), botsObs.refetch()])

  const tracker = new DegradedTracker({
    queryClient: qc,
    trackLive: true,
    getLive: bus.getLive,
    subscribeLive: bus.subscribeLive,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    isHidden: () => false,
    isOnline: () => true,
  })
  let notifications = 0
  const unsubTracker = tracker.subscribe(() => {
    notifications += 1
  })
  tracker.start()
  assert.equal(tracker.getSnapshot().degraded, false)

  // Both queries fail during the same outage -> single degraded state, data preserved
  convFail = true
  botsFail = true
  await convObs.refetch()
  assert.equal(tracker.getSnapshot().degraded, true)
  assert.equal(tracker.getSnapshot().kind, 'request')
  assert.equal(convObs.getCurrentResult().data?.length, 1)
  const notifsAfterFirst = notifications

  // Second query fails in same episode -> no duplicate notification emit
  await botsObs.refetch()
  assert.equal(notifications, notifsAfterFirst)

  // Collapse stays collapsed even when additional failures occur in the same episode
  tracker.collapse()
  assert.equal(tracker.getSnapshot().collapsed, true)
  await convObs.refetch()
  assert.equal(tracker.getSnapshot().collapsed, true)

  // Background auto-retry recovers automatically without manual retry click
  convFail = false
  botsFail = false
  const callsBeforeAuto = convCalls
  await clock.advance(3_000)
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(convCalls > callsBeforeAuto)
  assert.equal(tracker.getSnapshot().degraded, false)
  assert.equal(tracker.getSnapshot().collapsed, false)

  unsubTracker()
  tracker.stop()
  unsubConv()
  unsubBots()
  qc.clear()
})

test('C2: SSE disconnect degrades after grace period and auto-clears when stream reconnects', async () => {
  const clock = createFakeClock()
  const bus = createLiveBus(true)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tracker = new DegradedTracker({
    queryClient: qc,
    trackLive: true,
    getLive: bus.getLive,
    subscribeLive: bus.subscribeLive,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    isHidden: () => false,
    isOnline: () => true,
    sseGraceMs: 4_000,
  })
  tracker.start()

  // Brief drop under grace window does not trigger false alarm
  bus.setLive(false)
  await clock.advance(3_000)
  assert.equal(tracker.getSnapshot().degraded, false)
  bus.setLive(true)
  await clock.advance(2_000)
  assert.equal(tracker.getSnapshot().degraded, false)

  // Real disconnect past grace triggers stream degraded state
  bus.setLive(false)
  await clock.advance(4_000)
  assert.equal(tracker.getSnapshot().degraded, true)
  assert.equal(tracker.getSnapshot().kind, 'stream')

  // Stream reconnects -> immediately clears without clicking retry
  bus.setLive(true)
  assert.equal(tracker.getSnapshot().degraded, false)

  tracker.stop()
  qc.clear()
})

test('C4: manual retry backs off exponentially (2s, 4s, 8s) and never stacks concurrent requests', async () => {
  const clock = createFakeClock()
  const bus = createLiveBus(true)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let calls = 0
  let release = null

  const obs = new QueryObserver(qc, {
    queryKey: ['conversations'],
    queryFn: async () => {
      calls += 1
      if (calls === 1) return [{ id: 'inbox', kind: 'inbox', title: '收件箱', unread: 0 }]
      if (release) {
        await new Promise((r) => {
          const done = release
          release = null
          done(r)
        })
      }
      throw new TypeError('ERR_INSUFFICIENT_RESOURCES')
    },
  })
  const unsub = obs.subscribe(() => {})
  await obs.refetch() // initial success (calls = 1)
  await obs.refetch() // enters degraded (calls = 2)

  const tracker = new DegradedTracker({
    queryClient: qc,
    trackLive: true,
    getLive: bus.getLive,
    subscribeLive: bus.subscribeLive,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    isHidden: () => false,
    isOnline: () => true,
    manualBaseMs: 2_000,
    manualMaxMs: 30_000,
  })
  tracker.start()
  assert.equal(tracker.getSnapshot().degraded, true)

  // Hold the first manual retry in-flight and spam retry 4 more times
  let unblock
  release = (r) => {
    unblock = r
  }
  const first = tracker.retry()
  const stacked = await Promise.all([tracker.retry(), tracker.retry(), tracker.retry(), tracker.retry()])
  assert.deepEqual(stacked, [false, false, false, false])
  assert.equal(calls, 3)
  assert.equal(tracker.getSnapshot().retrying, true)

  unblock()
  assert.equal(await first, true)
  assert.equal(tracker.getSnapshot().retrying, false)
  assert.equal(tracker.getSnapshot().manualAttempts, 1)
  assert.equal(tracker.getSnapshot().cooldownSeconds, 2)

  // Clicking during 2s cooldown is rejected and sends zero requests
  assert.equal(await tracker.retry(), false)
  assert.equal(calls, 3)

  // After 1.5s still in cooldown
  await clock.advance(1_500)
  assert.equal(await tracker.retry(), false)
  assert.equal(calls, 3)

  // After remaining 500ms cooldown ends -> 2nd retry allowed, then backoff doubles to 4s
  await clock.advance(500)
  assert.equal(tracker.getSnapshot().cooldownSeconds, 0)
  assert.equal(await tracker.retry(), true)
  assert.equal(calls, 4)
  assert.equal(tracker.getSnapshot().manualAttempts, 2)
  assert.equal(tracker.getSnapshot().cooldownSeconds, 4)

  // Still blocked at 3s, allowed at 4s -> then backoff doubles to 8s
  await clock.advance(3_000)
  assert.equal(await tracker.retry(), false)
  await clock.advance(1_000)
  assert.equal(await tracker.retry(), true)
  assert.equal(calls, 5)
  assert.equal(tracker.getSnapshot().manualAttempts, 3)
  assert.equal(tracker.getSnapshot().cooldownSeconds, 8)

  tracker.stop()
  unsub()
  qc.clear()
})
