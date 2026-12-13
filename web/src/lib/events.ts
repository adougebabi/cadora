// One /api/v1/events connection per browser, not per tab (T-90, C5).
//
// Tabs compete for a Web Lock; the holder opens the stream and forwards every change and its live state over a
// BroadcastChannel. The other tabs only listen. When the holder closes (or its tab does), the lock passes to a
// waiting tab, which opens the stream and asks every tab to refetch once, since changes sent in the gap are lost.
// Browsers without Web Locks or BroadcastChannel fall back to one stream per tab.

type Change = (topics: string[]) => void
type Live = (live: boolean) => void
type Connect = (onChange: Change, onLive: Live, opts: { resyncOnFirstOpen: boolean }) => () => void

type Message = { type: 'change'; topics: string[] } | { type: 'live'; live: boolean } | { type: 'hello' }

const LOCK = 'cadora:events'
const CHANNEL = 'cadora:events'

function trace(text: string) {
  if (!import.meta.env.DEV) {
    try {
      if (localStorage.getItem('cadora:trace-requests') !== '1') return
    } catch {
      return
    }
  }
  console.debug(`[events] ${text}`)
}

type Elect = (lead: (takeover: boolean) => void, stepDown: () => void) => () => void

/** Web Locks: the browser hands the lock to exactly one tab and passes it on when that tab goes away. */
const electByLock: Elect = (lead) => {
  const quit = new AbortController()
  let release: (() => void) | undefined
  // Was another tab holding the stream when this one started? Then taking it over means a gap to refetch.
  let othersHeld = false
  void navigator.locks
    .query()
    .then((s) => (othersHeld = !!s.held?.some((l) => l.name === LOCK)))
    .catch(() => {})
    .finally(() => {
      if (quit.signal.aborted) return
      navigator.locks
        .request(LOCK, { signal: quit.signal }, () => {
          if (quit.signal.aborted) return
          lead(othersHeld)
          // Hold the lock until this tab unsubscribes or closes.
          return new Promise<void>((resolve) => (release = resolve))
        })
        .catch(() => {})
    })
  return () => {
    quit.abort()
    release?.()
  }
}

const LEASE_KEY = 'cadora:events-leader'
const LEASE_MS = 10_000
const RENEW_MS = 2_500

/**
 * Without Web Locks (they need a secure context, so plain-http installs lack them): a lease in localStorage that
 * the holder renews. A tab that finds it expired claims it, and keeps it only if its claim is still there a moment
 * later, so two tabs claiming at once end up with one holder.
 */
function electByLease(channel: BroadcastChannel): Elect {
  return (lead, stepDown) => {
    const id = Math.random().toString(36).slice(2)
    let leading = false
    let closed = false
    let claim: ReturnType<typeof setTimeout> | undefined
    const read = (): { id: string; until: number } | null => {
      try {
        return JSON.parse(localStorage.getItem(LEASE_KEY) ?? 'null')
      } catch {
        return null
      }
    }
    const write = () => localStorage.setItem(LEASE_KEY, JSON.stringify({ id, until: Date.now() + LEASE_MS }))
    let seenHolder = false
    const tick = () => {
      if (closed) return
      const lease = read()
      const held = !!lease && lease.until > Date.now()
      if (leading) {
        if (held && lease!.id !== id) {
          leading = false
          stepDown()
          return
        }
        write()
        return
      }
      if (held) {
        seenHolder = true
        return
      }
      if (claim) return
      // Only a holder this tab actually saw means a gap; a lease left by a tab closed long ago does not.
      const takeover = seenHolder
      write()
      claim = setTimeout(() => {
        claim = undefined
        if (closed || read()?.id !== id) return
        leading = true
        lead(takeover)
      }, 150 + Math.random() * 100)
    }
    const timer = setInterval(tick, RENEW_MS)
    const onBye = (e: MessageEvent) => {
      if ((e.data as { type?: string })?.type === 'bye' && !leading) setTimeout(tick, Math.random() * 100)
    }
    channel.addEventListener('message', onBye)
    const leave = () => {
      // Also a claim not yet confirmed: a remount (or reload) of this tab must not wait for it to expire.
      if (read()?.id === id) localStorage.removeItem(LEASE_KEY)
      if (!leading) return
      leading = false
      channel.postMessage({ type: 'bye' })
    }
    window.addEventListener('pagehide', leave)
    tick()
    return () => {
      closed = true
      clearInterval(timer)
      clearTimeout(claim)
      channel.removeEventListener('message', onBye)
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }
}

function storageWorks() {
  try {
    localStorage.setItem('cadora:probe', '1')
    localStorage.removeItem('cadora:probe')
    return true
  } catch {
    return false
  }
}

export function subscribeShared(connect: Connect, onChange: Change, onLive?: Live): () => void {
  const locks = typeof navigator !== 'undefined' && !!navigator.locks
  if (typeof BroadcastChannel === 'undefined' || (!locks && !storageWorks())) {
    return connect(onChange, (v) => onLive?.(v), { resyncOnFirstOpen: false })
  }
  const channel = new BroadcastChannel(CHANNEL)
  let leader = false
  let leaderLive = false
  let stop: (() => void) | undefined

  channel.addEventListener('message', (e: MessageEvent<Message>) => {
    const msg = e.data
    if (leader) {
      // A tab that just opened asks whether the stream is up.
      if (msg?.type === 'hello') channel.postMessage({ type: 'live', live: leaderLive } satisfies Message)
      return
    }
    if (msg?.type === 'change') onChange(msg.topics)
    else if (msg?.type === 'live') onLive?.(msg.live)
  })
  channel.postMessage({ type: 'hello' } satisfies Message)
  trace('listening for a tab holding the stream')

  const lead = (takeover: boolean) => {
    leader = true
    trace(takeover ? 'this tab takes over the stream' : 'this tab holds the stream')
    stop = connect(
      (topics) => {
        onChange(topics)
        channel.postMessage({ type: 'change', topics } satisfies Message)
      },
      (live) => {
        leaderLive = live
        onLive?.(live)
        channel.postMessage({ type: 'live', live } satisfies Message)
      },
      { resyncOnFirstOpen: takeover },
    )
  }
  const stepDown = () => {
    trace('another tab holds the stream now')
    stop?.()
    stop = undefined
    leader = false
  }
  const resign = locks ? electByLock(lead, stepDown) : electByLease(channel)(lead, stepDown)

  return () => {
    stop?.()
    stop = undefined
    resign()
    leader = false
    channel.close()
  }
}
