// From web/: node --test e2e/t134-recovery.test.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const storage = new Map()
globalThis.sessionStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
}
globalThis.DOMParser = class {
  parseFromString(src) {
    return { querySelector: () => src ? { getAttribute: () => src } : null }
  }
}

let generation = 0
async function boot(t, responses = ['v1.js']) {
  const recovery = await import(`../src/lib/chunk-recovery.ts?boot=${++generation}`)
  const log = []
  globalThis.window = new EventTarget()
  globalThis.location = { reload: () => log.push('reload') }
  navigator.onLine = true
  globalThis.fetch = async (url, options) => {
    log.push([url, options.cache])
    const response = responses.shift()
    if (response instanceof Error) throw response
    return { ok: typeof response === 'string', text: async () => response }
  }
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    log.push(delay)
    if (log.length < 30) queueMicrotask(callback)
  })
  recovery.installChunkRecovery(() => log.push('snapshot'))
  return { ...recovery, log }
}

const dispatch = (type, props) => window.dispatchEvent(Object.assign(new Event(type), props))
const settle = () => new Promise(resolve => setImmediate(resolve))
const probe = ['./index.html', 'no-cache']
const missing = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /old.js'))

test('Vite, global error and route share one probe loop, even across gateway failures', async t => {
  storage.clear()
  const { loadRoute, log } = await boot(t, [502, 504, new TypeError('fetch failed'), '', 'v2.js'])
  dispatch('vite:preloadError', { payload: new Error('CSS preload failed') })
  dispatch('error', { error: new Error('ChunkLoadError') })
  void loadRoute(missing)
  await settle()
  assert.deepEqual(log, [probe, 500, probe, 1000, probe, 2000, probe, 4000, probe, 'snapshot', 'reload'])

  const next = await boot(t, ['v2.js', 'v3.js'])
  await assert.rejects(next.loadRoute(missing), next.ChunkError)
  assert.deepEqual(next.log, [probe])
  dispatch('unhandledrejection', { reason: Object.assign(new Error('missing'), { name: 'ChunkLoadError' }) })
  await settle()
  assert.deepEqual(next.log, [probe, probe, 'snapshot', 'reload'])

  const previous = await boot(t, ['v2.js'])
  await assert.rejects(previous.loadRoute(missing), previous.ChunkError)
  assert.deepEqual(previous.log, [probe])
})

test('route catch works without Vite and the guard expires', async t => {
  storage.clear()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const first = await boot(t)
  void first.loadRoute(missing)
  await settle()
  assert.deepEqual(first.log, [probe, 'snapshot', 'reload'])
  Date.now.mock.mockImplementation(() => now + 61000)
  const second = await boot(t)
  dispatch('vite:preloadError', {})
  await settle()
  assert.deepEqual(second.log, first.log)
})

test('blocked session storage leaves the route with a Chinese error and no reload', async t => {
  storage.clear()
  const { loadRoute, log } = await boot(t)
  t.mock.method(sessionStorage, 'setItem', () => { throw new Error('storage unavailable') })
  await assert.rejects(loadRoute(missing), /页面资源加载失败/)
  assert.deepEqual(log, [probe])
})

test('ordinary request failures pass through and offline routes retry import on reconnect', async t => {
  storage.clear()
  const { loadRoute, log } = await boot(t)
  const api = new TypeError('Failed to fetch')
  dispatch('unhandledrejection', { reason: api })
  const http = Object.assign(new Error('ChunkLoadError'), { status: 504 })
  dispatch('error', { error: http })
  dispatch('vite:preloadError', { payload: http })
  await assert.rejects(loadRoute(() => Promise.reject(api)), api)
  navigator.onLine = false
  dispatch('vite:preloadError', {})
  const route = loadRoute(() => navigator.onLine ? 'online' : missing(), () => log.push('toast'))
  await settle()
  navigator.onLine = true
  dispatch('online', {})
  assert.equal(await route, 'online')
  assert.deepEqual(log, ['toast'])
})

test('drafts are consumed once, separated by account, conversation and field', async () => {
  // Resolve the app aliases without starting a dev server or calling the API.
  const hooks = registerHooks({
    resolve(id, context, next) {
      if (id === './backend') return { shortCircuit: true, url: 'data:text/javascript,export const api={imageUrl:id=>id}' }
      if (id.startsWith('@/')) return next(new URL('../src/' + id.slice(2) + '.ts', import.meta.url).href)
      if (id.startsWith('./') && !id.endsWith('.ts') && context.parentURL.includes('/src/')) return next(id + '.ts')
      return next(id)
    },
  })
  const { saveReloadDrafts, restoreReloadDrafts } = await import('../src/store/reload-drafts.ts')
  const { useUi } = await import('../src/store/ui.ts')
  const { useAttachments } = await import('../src/store/attachments.ts')
  hooks.deregister()
  storage.clear()
  const drafts = { 'pm:a': '私聊', 'group:a': '群聊', 'new-task:a:brief': '任务说明' }
  useUi.setState({ drafts })
  useAttachments.setState({ byConv: { 'pm:a': [{ image: { id: 'img' }, previewUrl: 'blob:local' }] } })
  saveReloadDrafts('Alex')
  useUi.setState({ drafts: {} })
  useAttachments.setState({ byConv: {} })
  restoreReloadDrafts('Alex')
  assert.deepEqual(useUi.getState().drafts, drafts)
  assert.equal(useAttachments.getState().byConv['pm:a'][0].previewUrl, 'img')
  assert.equal(storage.size, 0)
  saveReloadDrafts('Alex')
  useUi.setState({ drafts: {} })
  restoreReloadDrafts('Ben')
  assert.deepEqual(useUi.getState().drafts, {})
})

test('Vite evaluation errors stay retryable and wrapped chunk failures stay identifiable', async t => {
  const { isChunkError, loadRoute, ChunkError, log } = await boot(t)
  const runtime = new TypeError("Cannot read properties of undefined (reading 'startsWith')")
  dispatch('vite:preloadError', { payload: runtime })
  await assert.rejects(loadRoute(() => Promise.reject(runtime)), runtime)
  assert.equal(isChunkError(runtime), false)
  assert.equal(isChunkError(new ChunkError(new Error('missing'))), true)
  assert.deepEqual(log, [])
})
