// Vite emits preloadError before rejecting the same import. Keep the rejection
// intact so a failed recovery can reach the route's error boundary.
const preloadErrors = new WeakSet<object>()
const marker = 'cadora:chunk-reload'
const cooldown = 60_000
let pending: Promise<void> | undefined
let saveDrafts: () => void

export class ChunkError extends Error {
  constructor(cause: unknown) {
    // TanStack would otherwise reload immediately for the original message.
    super('页面资源加载失败', { cause })
  }
}

function isRequestError(error: unknown) {
  return error instanceof Error && 'status' in error && typeof error.status === 'number'
}

export function isChunkError(error: unknown) {
  if (error instanceof ChunkError) return true
  if (isRequestError(error)) return false
  if (error && typeof error === 'object' && preloadErrors.has(error)) return true
  const message = error instanceof Error ? error.message : String(error)
  return (error instanceof Error && error.name === 'ChunkLoadError') ||
    /^(ChunkLoadError\b|Loading chunk .+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed)/i.test(message)
}

async function reloadWhenReady(manual: boolean) {
  for (let delay = 500; navigator.onLine; delay = Math.min(delay * 2, 8000)) {
    let version: string | null = null
    try {
      const res = await fetch('./index.html', { cache: 'no-cache', signal: AbortSignal.timeout(8000) })
      if (res.ok) {
        const html = new DOMParser().parseFromString(await res.text(), 'text/html')
        // Use the target build's hashed entry. The old page and its replacement
        // must share one guard even when their own entry URLs differ.
        version = html.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null
      }
    } catch {
      // A restarting container can close the connection before sending headers.
    }
    if (version && navigator.onLine) {
      try {
        const now = Date.now()
        const attempts: Record<string, number> = JSON.parse(sessionStorage.getItem(marker) ?? '{}')
        for (const [src, at] of Object.entries(attempts)) {
          if (now - at >= cooldown || at > now) delete attempts[src]
        }
        if (!manual && Object.hasOwn(attempts, version)) return
        sessionStorage.setItem(marker, JSON.stringify({ ...attempts, [version]: now }))
        saveDrafts()
      } catch {
        // Without a durable guard an automatic reload could loop forever.
        if (!manual) return
      }
      location.reload()
      return new Promise<void>(() => {})
    }
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
}

export function recoverChunk(manual = false) {
  return pending ??= reloadWhenReady(manual).finally(() => { pending = undefined })
}

/** Manual refresh from the error page: keep unsent drafts, then reload right away. */
export function reloadNow() {
  try {
    saveDrafts?.()
  } catch {
    // A broken draft store must not block the refresh.
  }
  location.reload()
}

/** Request and network failures belong to the T-91 light notice, not the error page. */
export function isRequestFailure(error: unknown) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  if (isRequestError(error)) return true
  if (isChunkError(error)) return false
  const message = error instanceof Error ? error.message : String(error)
  return (error instanceof Error && error.name === 'AbortError') ||
    /^(Failed to fetch|NetworkError when attempting to fetch|Load failed|network error)/i.test(message)
}

export function installChunkRecovery(snapshot: () => void) {
  saveDrafts = snapshot
  window.addEventListener('vite:preloadError', (event) => {
    const error = event.payload
    // Vite also reports exceptions thrown while evaluating a downloaded module.
    if (isRequestError(error)) return
    if (error instanceof Error && /^(Unable to preload CSS|CSS preload failed)/i.test(error.message)) {
      preloadErrors.add(error)
    }
    if (error != null && !isChunkError(error)) return
    if (navigator.onLine) void recoverChunk()
  })
  const handle = (error: unknown) => {
    if (navigator.onLine && isChunkError(error)) void recoverChunk()
  }
  window.addEventListener('error', (event) => handle(event.error ?? event.message))
  window.addEventListener('unhandledrejection', (event) => handle(event.reason))
}

export async function loadRoute<T>(importer: () => Promise<T>, offline: () => void): Promise<T> {
  try {
    return await importer()
  } catch (error) {
    if (!isChunkError(error)) throw error
    if (navigator.onLine) await recoverChunk()
    if (!navigator.onLine) {
      offline()
      await new Promise((resolve) => window.addEventListener('online', resolve, { once: true }))
      return loadRoute(importer, offline)
    }
    throw new ChunkError(error)
  }
}
