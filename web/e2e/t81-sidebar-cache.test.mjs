// T-81 unit tests for versioned sidebar local cache.
// Run from web/: node --test e2e/t81-sidebar-cache.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SIDEBAR_CACHE_KEY,
  SIDEBAR_CACHE_VERSION,
  clearSidebarCache,
  readCachedBots,
  readCachedConversations,
  readCachedRunningCounts,
  readSidebarCache,
  writeSidebarCache,
  writeSidebarRunningCounts,
} from '../src/lib/sidebar-cache.ts'

function memoryStorage() {
  const map = new Map()
  return {
    writes: 0,
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      this.writes++
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
    raw(key = SIDEBAR_CACHE_KEY) {
      return map.get(key)
    },
  }
}

const scope = { user: 'demo', appVersion: 'v1.0.0', mode: 'real' }

const sampleConversations = [
  { id: 'inbox', kind: 'inbox', title: '收件箱', preview: '待审批', at: 1700000000000, unread: 0, pending: 2 },
  { id: 'pm:cc', kind: 'pm', projectId: 'cc', title: 'PM', preview: '已拆解 3 个任务', at: 1700000001000, unread: 0, pending: 0 },
  { id: 'group:cc', kind: 'group', projectId: 'cc', title: 'Cadora', preview: '正在开发中', at: 1700000002000, unread: 3, pending: 0 },
]

const sampleBots = [
  {
    id: 'cc-pm',
    projectId: 'cc',
    role: 'pm',
    name: '小美',
    engine: 'claude',
    status: 'idle',
    lastSeen: 1700000000000,
    costToday: 0.1,
    enabled: true,
    avatar: { seed: 1, shape: 'squircle' },
  },
  {
    id: 'cc-dev-1',
    projectId: 'cc',
    role: 'dev',
    name: '小克',
    engine: 'codex',
    status: 'working',
    lastSeen: 1700000000000,
    costToday: 0.2,
    enabled: true,
    avatar: { seed: 2, shape: 'round' },
  },
]

test('C2: empty storage returns null/undefined without fabricating data', () => {
  const storage = memoryStorage()
  assert.equal(readSidebarCache(scope, storage), null)
  assert.equal(readCachedConversations(scope, storage), undefined)
  assert.equal(readCachedBots(scope, storage), undefined)
  assert.equal(readCachedRunningCounts(scope, storage), undefined)
})

test('C1: persists conversations, bots, and runningCounts across partial writes and reads them back', () => {
  const storage = memoryStorage()
  assert.equal(writeSidebarCache(scope, { conversations: sampleConversations }, storage), true)
  assert.equal(writeSidebarCache(scope, { bots: sampleBots }, storage), true)
  assert.equal(writeSidebarRunningCounts(scope, { cc: 2 }, storage), true)

  const entry = readSidebarCache(scope, storage)
  assert.ok(entry)
  assert.equal(entry.version, SIDEBAR_CACHE_VERSION)
  assert.deepEqual(entry.conversations, sampleConversations)
  assert.deepEqual(entry.bots, sampleBots)
  assert.deepEqual(entry.runningCounts, { cc: 2 })
})

test('writeSidebarRunningCounts avoids redundant storage writes when values are unchanged', () => {
  const storage = memoryStorage()
  assert.equal(writeSidebarRunningCounts(scope, { cc: 2 }, storage), true)
  const writesAfterFirst = storage.writes
  assert.equal(writeSidebarRunningCounts(scope, { cc: 2 }, storage), false)
  assert.equal(storage.writes, writesAfterFirst)
  assert.equal(writeSidebarRunningCounts(scope, { cc: 0 }, storage), true)
  assert.deepEqual(readCachedRunningCounts(scope, storage), { cc: 0 })
})

test('C3: updating conversations overwrites stale data and prunes removed project runningCounts', () => {
  const storage = memoryStorage()
  writeSidebarCache(scope, { conversations: sampleConversations, bots: sampleBots, runningCounts: { cc: 2, old: 5 } }, storage)

  const updated = sampleConversations.map((c) => (c.id === 'group:cc' ? { ...c, unread: 0, title: 'Cadora New' } : c))
  writeSidebarCache(scope, { conversations: updated }, storage)

  assert.deepEqual(readCachedConversations(scope, storage), updated)
  assert.deepEqual(readCachedRunningCounts(scope, storage), { cc: 2 })
})

test('version, appVersion, user, and mode mismatches invalidate cache read so skeleton is used', () => {
  const storage = memoryStorage()
  writeSidebarCache(scope, { conversations: sampleConversations, bots: sampleBots }, storage)

  // Schema version mismatch
  const parsed = JSON.parse(storage.raw())
  storage.setItem(SIDEBAR_CACHE_KEY, JSON.stringify({ ...parsed, version: SIDEBAR_CACHE_VERSION + 1 }))
  assert.equal(readSidebarCache(scope, storage), null)

  // Restore valid cache, then check appVersion / user / mode mismatches
  writeSidebarCache(scope, { conversations: sampleConversations, bots: sampleBots }, storage)
  assert.equal(readSidebarCache({ ...scope, appVersion: 'v2.0.0' }, storage), null)
  assert.equal(readSidebarCache({ ...scope, user: 'other-user' }, storage), null)
  assert.equal(readSidebarCache({ ...scope, mode: 'mock' }, storage), null)
  assert.ok(readSidebarCache(scope, storage))
})

test('corrupt JSON, invalid shapes, throwing storage, and clearSidebarCache are handled safely', () => {
  const storage = memoryStorage()
  storage.setItem(SIDEBAR_CACHE_KEY, '{broken-json')
  assert.equal(readSidebarCache(scope, storage), null)

  storage.setItem(
    SIDEBAR_CACHE_KEY,
    JSON.stringify({
      version: SIDEBAR_CACHE_VERSION,
      user: scope.user,
      appVersion: scope.appVersion,
      mode: scope.mode,
      savedAt: Date.now(),
      conversations: [{ id: 'bad', kind: 'unknown', title: 'x' }],
    }),
  )
  assert.equal(readSidebarCache(scope, storage), null)

  writeSidebarCache(scope, { conversations: sampleConversations }, storage)
  clearSidebarCache(storage)
  assert.equal(readSidebarCache(scope, storage), null)

  const brokenStorage = {
    getItem() {
      throw new Error('blocked')
    },
    setItem() {
      throw new Error('quota')
    },
    removeItem() {
      throw new Error('blocked')
    },
  }
  assert.equal(readSidebarCache(scope, brokenStorage), null)
  assert.equal(writeSidebarCache(scope, { conversations: sampleConversations }, brokenStorage), false)
  assert.doesNotThrow(() => clearSidebarCache(brokenStorage))
})
