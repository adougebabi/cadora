import type { Query, QueryClient } from '@tanstack/react-query'

const OVERVIEW_KEY = 'overview'

interface OverviewLike {
  failures?: number
}

export const MANUAL_RETRY_BASE_MS = 2_000
export const MANUAL_RETRY_MAX_MS = 30_000
export const AUTO_RETRY_BASE_MS = 3_000
export const AUTO_RETRY_MAX_MS = 30_000
export const SSE_DISCONNECT_GRACE_MS = 4_000

export type DegradedKind = 'request' | 'stream' | null

export interface DegradedSnapshot {
  degraded: boolean
  kind: DegradedKind
  collapsed: boolean
  retrying: boolean
  cooldownSeconds: number
  nextManualRetryAt: number
  manualAttempts: number
}

export const INITIAL_DEGRADED_SNAPSHOT: DegradedSnapshot = {
  degraded: false,
  kind: null,
  collapsed: false,
  retrying: false,
  cooldownSeconds: 0,
  nextManualRetryAt: 0,
  manualAttempts: 0,
}

/** Exponential backoff capped at maxMs (attempt is 1-based). */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number): number {
  const step = Math.max(1, Math.floor(attempt))
  return Math.min(maxMs, baseMs * 2 ** (step - 1))
}

/** True when an error represents a control-plane timeout, disconnect, rate-limit, or 5xx failure. */
export function isDegradedError(error: unknown): boolean {
  if (error == null) return false
  if (typeof error === 'object' && 'status' in error && typeof (error as { status: unknown }).status === 'number') {
    const status = (error as { status: number }).status
    if (status === 401) return false
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) return false
    return true
  }
  return true
}

/**
 * True when an active query is degraded.
 * Quota probes manage their own inline error block (ui-spec C-21) and never trigger the global bar.
 */
export function isTrackedDegradedQuery(query: Pick<Query, 'queryKey' | 'state' | 'getObserversCount'>): boolean {
  if (query.getObserversCount() <= 0) return false
  const root = query.queryKey[0]
  if (root === 'quota') return false
  if (root === OVERVIEW_KEY) {
    const snap = query.state.data as OverviewLike | undefined
    if ((snap?.failures ?? 0) > 0) return true
    return query.state.status === 'error' && isDegradedError(query.state.error)
  }
  return query.state.status === 'error' && isDegradedError(query.state.error)
}

export interface DegradedTrackerDeps {
  queryClient: QueryClient
  trackLive: boolean
  getLive: () => boolean
  subscribeLive: (listener: (live: boolean) => void) => () => void
  now?: () => number
  isHidden?: () => boolean
  isOnline?: () => boolean
  setTimeoutFn?: typeof setTimeout
  clearTimeoutFn?: typeof clearTimeout
  manualBaseMs?: number
  manualMaxMs?: number
  autoBaseMs?: number
  autoMaxMs?: number
  sseGraceMs?: number
}

export class DegradedTracker {
  private readonly queryClient: QueryClient
  private readonly trackLive: boolean
  private readonly getLive: () => boolean
  private readonly subscribeLive: (listener: (live: boolean) => void) => () => void
  private readonly now: () => number
  private readonly isHidden: () => boolean
  private readonly isOnline: () => boolean
  private readonly setTimeoutFn: typeof setTimeout
  private readonly clearTimeoutFn: typeof clearTimeout
  private readonly manualBaseMs: number
  private readonly manualMaxMs: number
  private readonly autoBaseMs: number
  private readonly autoMaxMs: number
  private readonly sseGraceMs: number

  private listeners = new Set<() => void>()
  private unsubscribers: (() => void)[] = []
  private started = false
  private sseDegraded = false
  private sseTimer: ReturnType<typeof setTimeout> | undefined
  private autoTimer: ReturnType<typeof setTimeout> | undefined
  private countdownTimer: ReturnType<typeof setTimeout> | undefined

  private degraded = false
  private kind: DegradedKind = null
  private collapsed = false
  private retrying = false
  private manualAttempts = 0
  private nextManualRetryAt = 0
  private autoAttempts = 0
  private snapshot: DegradedSnapshot = INITIAL_DEGRADED_SNAPSHOT

  constructor(deps: DegradedTrackerDeps) {
    this.queryClient = deps.queryClient
    this.trackLive = deps.trackLive
    this.getLive = deps.getLive
    this.subscribeLive = deps.subscribeLive
    this.now = deps.now ?? (() => Date.now())
    this.isHidden = deps.isHidden ?? (() => typeof document !== 'undefined' && document.hidden)
    this.isOnline = deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
    this.setTimeoutFn = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimeoutFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id))
    this.manualBaseMs = deps.manualBaseMs ?? MANUAL_RETRY_BASE_MS
    this.manualMaxMs = deps.manualMaxMs ?? MANUAL_RETRY_MAX_MS
    this.autoBaseMs = deps.autoBaseMs ?? AUTO_RETRY_BASE_MS
    this.autoMaxMs = deps.autoMaxMs ?? AUTO_RETRY_MAX_MS
    this.sseGraceMs = deps.sseGraceMs ?? SSE_DISCONNECT_GRACE_MS
  }

  start() {
    if (this.started) return
    this.started = true

    const unsubCache = this.queryClient.getQueryCache().subscribe(() => {
      this.recompute()
    })
    this.unsubscribers.push(unsubCache)

    if (this.trackLive) {
      const unsubLive = this.subscribeLive((live) => {
        this.onLiveChange(live)
      })
      this.unsubscribers.push(unsubLive)
      this.onLiveChange(this.getLive())
    }

    if (typeof window !== 'undefined') {
      const onOffline = () => {
        if (this.trackLive && !this.getLive()) {
          this.clearSseTimer()
          this.sseDegraded = true
          this.recompute()
        }
      }
      const onOnline = () => {
        if (this.trackLive && !this.getLive()) this.armSseGrace()
        this.recompute()
      }
      window.addEventListener('offline', onOffline)
      window.addEventListener('online', onOnline)
      this.unsubscribers.push(() => {
        window.removeEventListener('offline', onOffline)
        window.removeEventListener('online', onOnline)
      })
    }

    if (typeof document !== 'undefined') {
      const onVisibility = () => {
        if (this.isHidden()) {
          this.clearSseTimer()
          this.clearAutoTimer()
          return
        }
        if (this.trackLive && !this.getLive() && !this.sseDegraded) this.armSseGrace()
        this.recompute()
      }
      document.addEventListener('visibilitychange', onVisibility)
      this.unsubscribers.push(() => document.removeEventListener('visibilitychange', onVisibility))
    }

    this.recompute()
  }

  stop() {
    if (!this.started) return
    this.started = false
    for (const unsub of this.unsubscribers) unsub()
    this.unsubscribers = []
    this.clearSseTimer()
    this.clearAutoTimer()
    this.clearCountdownTimer()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): DegradedSnapshot => this.snapshot

  collapse = () => {
    if (!this.degraded || this.collapsed) return
    this.collapsed = true
    this.emit()
  }

  /** Triggers a backoff-guarded retry without overlapping any in-flight request. */
  retry = async (): Promise<boolean> => {
    const current = this.now()
    if (this.retrying || current < this.nextManualRetryAt) return false
    const failed = this.getFailedQueries()
    if (!this.degraded && failed.length === 0) return false

    this.clearAutoTimer()
    this.retrying = true
    this.emit()

    try {
      if (failed.length > 0) {
        const keys = new Set(failed)
        await this.queryClient.refetchQueries(
          { type: 'active', predicate: (q) => keys.has(q) },
          { cancelRefetch: false },
        )
      } else if (this.sseDegraded) {
        const probe = this.queryClient
          .getQueryCache()
          .getAll()
          .find(
            (q) =>
              q.getObserversCount() > 0 &&
              q.state.fetchStatus !== 'fetching' &&
              (q.queryKey[0] === 'conversations' || q.queryKey[0] === OVERVIEW_KEY),
          )
        if (probe) {
          await this.queryClient.refetchQueries(
            { type: 'active', predicate: (q) => q === probe },
            { cancelRefetch: false },
          )
        }
      }
    } finally {
      this.retrying = false
      this.recompute(true)
      if (this.degraded) {
        this.manualAttempts += 1
        const delay = backoffDelay(this.manualAttempts, this.manualBaseMs, this.manualMaxMs)
        this.nextManualRetryAt = this.now() + delay
        this.scheduleCountdownTick()
        if (this.getNonOverviewFailedQueries().length > 0) {
          this.autoAttempts = Math.max(this.autoAttempts, this.manualAttempts)
          const autoDelay = Math.max(
            delay + this.autoBaseMs,
            backoffDelay(this.autoAttempts + 1, this.autoBaseMs, this.autoMaxMs),
          )
          this.scheduleAutoRetry(autoDelay)
        }
      }
      this.emit()
    }
    return true
  }

  private getFailedQueries(): Query[] {
    return this.queryClient.getQueryCache().getAll().filter((q) => isTrackedDegradedQuery(q))
  }

  private getNonOverviewFailedQueries(): Query[] {
    return this.getFailedQueries().filter((q) => q.queryKey[0] !== OVERVIEW_KEY)
  }

  private onLiveChange(live: boolean) {
    if (live) {
      this.clearSseTimer()
      if (this.sseDegraded) {
        this.sseDegraded = false
        this.recompute()
      }
      return
    }
    if (!this.isOnline()) {
      this.clearSseTimer()
      if (!this.sseDegraded) {
        this.sseDegraded = true
        this.recompute()
      }
      return
    }
    this.armSseGrace()
  }

  private armSseGrace() {
    if (this.sseDegraded || this.sseTimer !== undefined || this.isHidden()) return
    this.sseTimer = this.setTimeoutFn(() => {
      this.sseTimer = undefined
      if (!this.started || !this.trackLive || this.getLive() || this.isHidden()) return
      this.sseDegraded = true
      this.recompute()
    }, this.sseGraceMs)
  }

  private clearSseTimer() {
    if (this.sseTimer !== undefined) {
      this.clearTimeoutFn(this.sseTimer)
      this.sseTimer = undefined
    }
  }

  private scheduleAutoRetry(delayMs?: number) {
    if (this.autoTimer !== undefined || this.isHidden() || this.retrying) return
    const wait = delayMs ?? backoffDelay(this.autoAttempts + 1, this.autoBaseMs, this.autoMaxMs)
    this.autoTimer = this.setTimeoutFn(() => {
      this.autoTimer = undefined
      void this.runAutoRetry()
    }, wait)
  }

  private async runAutoRetry() {
    if (!this.started || this.isHidden() || this.retrying) return
    const targets = this.getNonOverviewFailedQueries().filter((q) => q.state.fetchStatus !== 'fetching')
    if (targets.length === 0) return
    this.autoAttempts += 1
    const targetSet = new Set(targets)
    try {
      await this.queryClient.refetchQueries(
        { type: 'active', predicate: (q) => targetSet.has(q) },
        { cancelRefetch: false },
      )
    } finally {
      this.recompute()
    }
  }

  private clearAutoTimer() {
    if (this.autoTimer !== undefined) {
      this.clearTimeoutFn(this.autoTimer)
      this.autoTimer = undefined
    }
  }

  private scheduleCountdownTick() {
    this.clearCountdownTimer()
    const remaining = this.nextManualRetryAt - this.now()
    if (remaining <= 0) {
      this.nextManualRetryAt = 0
      return
    }
    const step = (remaining % 1_000) || 1_000
    this.countdownTimer = this.setTimeoutFn(() => {
      this.countdownTimer = undefined
      if (!this.started) return
      if (this.now() >= this.nextManualRetryAt) {
        this.nextManualRetryAt = 0
      } else {
        this.scheduleCountdownTick()
      }
      this.emit()
    }, Math.min(step, 1_000))
  }

  private clearCountdownTimer() {
    if (this.countdownTimer !== undefined) {
      this.clearTimeoutFn(this.countdownTimer)
      this.countdownTimer = undefined
    }
  }

  private recompute(suppressEmit = false) {
    const failed = this.getFailedQueries()
    const hasQueryFailure = failed.length > 0
    const nextDegraded = hasQueryFailure || this.sseDegraded
    const nextKind: DegradedKind = hasQueryFailure ? 'request' : this.sseDegraded ? 'stream' : null

    if (!nextDegraded) {
      this.degraded = false
      this.kind = null
      this.collapsed = false
      this.manualAttempts = 0
      this.nextManualRetryAt = 0
      this.autoAttempts = 0
      this.clearAutoTimer()
      this.clearCountdownTimer()
    } else {
      this.degraded = true
      this.kind = nextKind
      const hasNonOverview = failed.some((q) => q.queryKey[0] !== OVERVIEW_KEY)
      if (hasNonOverview && !this.retrying) {
        this.scheduleAutoRetry()
      } else if (!hasNonOverview) {
        this.autoAttempts = 0
        this.clearAutoTimer()
      }
    }

    if (!suppressEmit) this.emit()
  }

  private emit() {
    const remainingMs = Math.max(0, this.nextManualRetryAt - this.now())
    const cooldownSeconds = remainingMs > 0 ? Math.ceil(remainingMs / 1_000) : 0
    const prev = this.snapshot
    if (
      prev.degraded === this.degraded &&
      prev.kind === this.kind &&
      prev.collapsed === this.collapsed &&
      prev.retrying === this.retrying &&
      prev.cooldownSeconds === cooldownSeconds &&
      prev.nextManualRetryAt === this.nextManualRetryAt &&
      prev.manualAttempts === this.manualAttempts
    ) {
      return
    }
    this.snapshot = {
      degraded: this.degraded,
      kind: this.kind,
      collapsed: this.collapsed,
      retrying: this.retrying,
      cooldownSeconds,
      nextManualRetryAt: this.nextManualRetryAt,
      manualAttempts: this.manualAttempts,
    }
    for (const listener of this.listeners) listener()
  }
}
