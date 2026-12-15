import { demoStorageKey } from '../mock/config.ts'
import type { Bot, Conversation } from './types'

export const SIDEBAR_CACHE_KEY = demoStorageKey('cadora.sidebar.cache')
export const SIDEBAR_CACHE_VERSION = 1

export type SidebarCacheMode = 'real' | 'mock'

export interface SidebarCacheScope {
  user: string
  appVersion?: string
  mode?: SidebarCacheMode
}

export interface SidebarCacheEntry {
  version: number
  user: string
  appVersion: string
  mode: SidebarCacheMode
  savedAt: number
  conversations?: Conversation[]
  bots?: Bot[]
  runningCounts?: Record<string, number>
}

export interface SidebarCachePatch {
  conversations?: Conversation[]
  bots?: Bot[]
  runningCounts?: Record<string, number>
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const CONVERSATION_KINDS = new Set(['inbox', 'pm', 'group'])
const BOT_ROLES = new Set(['pm', 'design', 'dev', 'verify'])
const BOT_STATUSES = new Set(['idle', 'working', 'stuck', 'waiting', 'offline'])
const AVATAR_SHAPES = new Set(['round', 'squircle', 'blob'])

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isConversation(value: unknown): value is Conversation {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || !value.id) return false
  if (typeof value.kind !== 'string' || !CONVERSATION_KINDS.has(value.kind)) return false
  if (typeof value.title !== 'string') return false
  if (value.projectId !== undefined && typeof value.projectId !== 'string') return false
  if (value.preview !== undefined && typeof value.preview !== 'string') return false
  if (value.at !== undefined && !isFiniteNumber(value.at)) return false
  if (value.unread !== undefined && !isFiniteNumber(value.unread)) return false
  if (value.pending !== undefined && !isFiniteNumber(value.pending)) return false
  return true
}

function isBot(value: unknown): value is Bot {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || !value.id) return false
  if (typeof value.projectId !== 'string') return false
  if (typeof value.role !== 'string' || !BOT_ROLES.has(value.role)) return false
  if (typeof value.name !== 'string') return false
  if (typeof value.status !== 'string' || !BOT_STATUSES.has(value.status)) return false
  if (!isRecord(value.avatar)) return false
  if (!isFiniteNumber(value.avatar.seed)) return false
  if (typeof value.avatar.shape !== 'string' || !AVATAR_SHAPES.has(value.avatar.shape)) return false
  if (value.deleted !== undefined && typeof value.deleted !== 'boolean') return false
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return false
  return true
}

function isRunningCounts(value: unknown): value is Record<string, number> {
  if (!isRecord(value)) return false
  for (const count of Object.values(value)) {
    if (!isFiniteNumber(count) || count < 0) return false
  }
  return true
}

function normalizeScope(scope: SidebarCacheScope): { user: string; appVersion: string; mode: SidebarCacheMode } | null {
  if (!scope.user) return null
  return {
    user: scope.user,
    appVersion: scope.appVersion ?? '',
    mode: scope.mode ?? 'real',
  }
}

export function readSidebarCache(scope: SidebarCacheScope, storage?: StorageLike | null): SidebarCacheEntry | null {
  const normalized = normalizeScope(scope)
  if (!normalized) return null
  const store = storage === undefined ? defaultStorage() : storage
  if (!store) return null
  let raw: string | null
  try {
    raw = store.getItem(SIDEBAR_CACHE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (parsed.version !== SIDEBAR_CACHE_VERSION) return null
  if (parsed.user !== normalized.user) return null
  if (parsed.appVersion !== normalized.appVersion) return null
  if (parsed.mode !== normalized.mode) return null
  if (!isFiniteNumber(parsed.savedAt)) return null
  if (parsed.conversations !== undefined && (!Array.isArray(parsed.conversations) || !parsed.conversations.every(isConversation))) {
    return null
  }
  if (parsed.bots !== undefined && (!Array.isArray(parsed.bots) || !parsed.bots.every(isBot))) {
    return null
  }
  if (parsed.runningCounts !== undefined && !isRunningCounts(parsed.runningCounts)) {
    return null
  }
  return {
    version: SIDEBAR_CACHE_VERSION,
    user: normalized.user,
    appVersion: normalized.appVersion,
    mode: normalized.mode,
    savedAt: parsed.savedAt,
    ...(parsed.conversations !== undefined ? { conversations: parsed.conversations } : {}),
    ...(parsed.bots !== undefined ? { bots: parsed.bots } : {}),
    ...(parsed.runningCounts !== undefined ? { runningCounts: parsed.runningCounts } : {}),
  }
}

export function readCachedConversations(scope: SidebarCacheScope, storage?: StorageLike | null): Conversation[] | undefined {
  return readSidebarCache(scope, storage)?.conversations
}

export function readCachedBots(scope: SidebarCacheScope, storage?: StorageLike | null): Bot[] | undefined {
  return readSidebarCache(scope, storage)?.bots
}

export function readCachedRunningCounts(scope: SidebarCacheScope, storage?: StorageLike | null): Record<string, number> | undefined {
  return readSidebarCache(scope, storage)?.runningCounts
}

export function writeSidebarCache(scope: SidebarCacheScope, patch: SidebarCachePatch, storage?: StorageLike | null): boolean {
  const normalized = normalizeScope(scope)
  if (!normalized) return false
  const store = storage === undefined ? defaultStorage() : storage
  if (!store) return false
  const existing = readSidebarCache(normalized, store)
  const conversations = patch.conversations !== undefined ? patch.conversations : existing?.conversations
  const bots = patch.bots !== undefined ? patch.bots : existing?.bots
  let runningCounts = existing?.runningCounts ? { ...existing.runningCounts } : undefined
  if (patch.runningCounts) {
    runningCounts = { ...(runningCounts ?? {}) }
    for (const [projectId, count] of Object.entries(patch.runningCounts)) {
      if (isFiniteNumber(count) && count >= 0) runningCounts[projectId] = count
    }
  }
  if (patch.conversations && runningCounts) {
    const activeProjects = new Set(
      patch.conversations.flatMap((c) => (c.kind === 'group' && c.projectId ? [c.projectId] : [])),
    )
    const pruned: Record<string, number> = {}
    for (const [projectId, count] of Object.entries(runningCounts)) {
      if (activeProjects.has(projectId)) pruned[projectId] = count
    }
    runningCounts = pruned
  }
  const entry: SidebarCacheEntry = {
    version: SIDEBAR_CACHE_VERSION,
    user: normalized.user,
    appVersion: normalized.appVersion,
    mode: normalized.mode,
    savedAt: Date.now(),
    ...(conversations !== undefined ? { conversations } : {}),
    ...(bots !== undefined ? { bots } : {}),
    ...(runningCounts !== undefined ? { runningCounts } : {}),
  }
  try {
    store.setItem(SIDEBAR_CACHE_KEY, JSON.stringify(entry))
    return true
  } catch {
    return false
  }
}

export function writeSidebarRunningCounts(
  scope: SidebarCacheScope,
  liveCounts: Record<string, number>,
  storage?: StorageLike | null,
): boolean {
  const entries = Object.entries(liveCounts).filter(([, count]) => isFiniteNumber(count) && count >= 0)
  if (entries.length === 0) return false
  const existing = readCachedRunningCounts(scope, storage)
  const changed = entries.some(([projectId, count]) => existing?.[projectId] !== count)
  if (!changed) return false
  return writeSidebarCache(scope, { runningCounts: Object.fromEntries(entries) }, storage)
}

export function clearSidebarCache(storage?: StorageLike | null): void {
  const store = storage === undefined ? defaultStorage() : storage
  if (!store) return
  try {
    store.removeItem(SIDEBAR_CACHE_KEY)
  } catch {
    /* ignore unavailable storage */
  }
}
