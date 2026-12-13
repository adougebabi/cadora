// Request layer (T-90): one in-flight request per endpoint, retry backoff with jitter, and a trace of who sent what.
//
// - Same method + path while the previous one has not returned: callers share one fetch (C1). A caller that aborts
//   only stops waiting; the fetch is aborted once every caller has.
// - After a write finishes, a GET that was already in flight may hold pre-write data. Late callers then wait for
//   it to land and share one fresh follow-up request, so there is never a second request for the same path at once.
// - Trace: in dev builds (or with localStorage `cadora:trace-requests` = 1) every request is logged with its
//   caller and the reason it was sent, and `window.__cadoraRequests` holds per-path counts and overlaps.

export interface RequestStat {
  /** Requests actually sent. */
  sent: number
  /** Calls answered by joining a request already in flight. */
  shared: number
  /** Requests sent while another one for the same path was still in flight; should stay 0. */
  overlaps: number
  /** Time of the last request sent. */
  lastAt: number
}

interface Flight {
  key: string
  promise: Promise<unknown>
  controller: AbortController
  waiters: number
  /** A write finished while this was in flight: its answer may be from before the write. */
  stale: boolean
}

const flights = new Map<string, Flight>()
const inFlightCount = new Map<string, number>()
const stats = new Map<string, RequestStat>()

function traceOn(): boolean {
  if (import.meta.env?.DEV) return true
  try {
    return globalThis.localStorage?.getItem('cadora:trace-requests') === '1'
  } catch {
    return false
  }
}

let reason: string | undefined
let reasonTimer: ReturnType<typeof setTimeout> | undefined

/** Labels the requests started during this tick (e.g. `event:tasks`, `mutation`), for the trace. */
export function noteReason(label: string) {
  reason = label
  clearTimeout(reasonTimer)
  reasonTimer = setTimeout(() => (reason = undefined), 0)
}

/** First stack frame outside the request layer: the hook or component that asked for the data. */
function caller(): string {
  const stack = new Error().stack?.split('\n') ?? []
  for (const line of stack.slice(1)) {
    if (/request\.ts|http\.ts|backend\.ts|node_modules|@tanstack|chunk-/.test(line)) continue
    const m = line.match(/at\s+(?:async\s+)?([^\s(]+)?\s*\(?(?:.*\/)?([^/?:]+)(?:\?[^:]*)?:(\d+)/) ?? line.match(/^([^@]*)@(?:.*\/)?([^/?:]+)(?:\?[^:]*)?:(\d+)/)
    if (m) return `${m[1] || '(anonymous)'} ${m[2]}:${m[3]}`
  }
  return 'unknown'
}

function stat(key: string): RequestStat {
  let s = stats.get(key)
  if (!s) stats.set(key, (s = { sent: 0, shared: 0, overlaps: 0, lastAt: 0 }))
  return s
}

function trace(kind: 'sent' | 'shared' | 'follow-up', key: string, s: RequestStat, prevAt: number) {
  if (!traceOn()) return
  const since = prevAt ? ` +${((Date.now() - prevAt) / 1000).toFixed(1)}s since last` : ''
  console.debug(`[api] ${key} ${kind} #${s.sent}${since} · by ${caller()}${reason ? ` · reason ${reason}` : ''}`)
}

function leave(f: Flight) {
  f.waiters--
  if (f.waiters > 0) return
  f.controller.abort()
  if (flights.get(f.key) === f) flights.delete(f.key)
}

function join<T>(f: Flight, signal?: AbortSignal): Promise<T> {
  f.waiters++
  if (!signal) return f.promise as Promise<T>
  if (signal.aborted) {
    leave(f)
    return Promise.reject(signal.reason)
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      leave(f)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    f.promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort)
        resolve(v as T)
      },
      (e) => {
        signal.removeEventListener('abort', onAbort)
        reject(e)
      },
    )
  })
}

/** Runs `run` once per key at a time; callers arriving while it is in flight share its result. */
export function dedupe<T>(key: string, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const current = flights.get(key)
  if (current && !current.stale) {
    stat(key).shared++
    trace('shared', key, stat(key), 0)
    return join<T>(current, signal)
  }
  if (current?.stale) {
    // Wait for the stale one to land, then share one fresh request: no overlap, and the answer is post-write.
    trace('follow-up', key, stat(key), 0)
    const settled = current.promise.then(() => undefined, () => undefined)
    return settled.then(() => {
      signal?.throwIfAborted()
      return dedupe(key, run, signal)
    })
  }
  const controller = new AbortController()
  const s = stat(key)
  const prevAt = s.lastAt
  if ((inFlightCount.get(key) ?? 0) > 0) s.overlaps++
  s.sent++
  s.lastAt = Date.now()
  trace('sent', key, s, prevAt)
  inFlightCount.set(key, (inFlightCount.get(key) ?? 0) + 1)
  const f: Flight = { key, controller, waiters: 0, stale: false, promise: Promise.resolve() }
  f.promise = run(controller.signal).finally(() => {
    inFlightCount.set(key, (inFlightCount.get(key) ?? 1) - 1)
    if (flights.get(key) === f) flights.delete(key)
  })
  flights.set(key, f)
  return join<T>(f, signal)
}

/** A write finished: requests in flight may answer with pre-write data, so later callers get a fresh one. */
export function markInFlightStale() {
  for (const f of flights.values()) f.stale = true
}

/**
 * Exponential backoff with jitter: 1s, 2s, 4s … capped at 30s, each spread ±20% so many tabs or queries that
 * failed together do not retry in the same instant.
 */
export function backoffDelay(attempt: number, baseMs = 1_000, capMs = 30_000): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt))
  return Math.round(Math.min(capMs, exp * (0.8 + Math.random() * 0.4)))
}

export function requestStats(): Record<string, RequestStat> {
  return Object.fromEntries(stats)
}

export function resetRequestStats() {
  stats.clear()
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { __cadoraRequests: unknown }).__cadoraRequests = {
    stats: requestStats,
    reset: resetRequestStats,
    /** Turns the console trace on outside dev builds; reload to apply. */
    trace: (on = true) => localStorage.setItem('cadora:trace-requests', on ? '1' : '0'),
  }
}
