import type { Task } from './types'

export type PushStatus = 'pushed' | 'unpushed' | 'unknown'

export interface TaskPushInfo {
  branch: string | null
  commitSha: string | null
  shortCommit: string | null
  pushedAt: number | null
  status: PushStatus
}

const ZERO_SHA_RE = /^0+$/

/** Returns a short commit hash (up to 7 chars), or null when missing / empty / all zeros. */
export function shortCommitSha(sha?: string | null): string | null {
  if (typeof sha !== 'string') return null
  const trimmed = sha.trim()
  if (!trimmed || ZERO_SHA_RE.test(trimmed)) return null
  return trimmed.length > 7 ? trimmed.slice(0, 7) : trimmed
}

/** Normalizes a push timestamp (ms epoch or date string); returns null for absent, 0, negative, or invalid values. */
export function normalizePushedAt(value?: number | string | null): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || ZERO_SHA_RE.test(trimmed)) return null
    const asNum = Number(trimmed)
    if (Number.isFinite(asNum)) return asNum > 0 ? asNum : null
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

/** Extracts normalized branch, commit, push timestamp, and push state from a Task. */
export function getTaskPushInfo(task: Pick<Task, 'branch' | 'commitSha' | 'pushed' | 'pushedAt'>): TaskPushInfo {
  const branch = typeof task.branch === 'string' && task.branch.trim() ? task.branch.trim() : null
  const shortCommit = shortCommitSha(task.commitSha)
  const commitSha = shortCommit ? task.commitSha!.trim() : null
  const pushedAt = normalizePushedAt(task.pushedAt)
  let status: PushStatus = 'unknown'
  if (task.pushed === false) status = 'unpushed'
  else if (task.pushed === true || pushedAt !== null) status = 'pushed'
  return { branch, commitSha, shortCommit, pushedAt, status }
}

const THIRTY_DAYS_MS = 30 * 86_400_000

/** Formats a valid push timestamp as relative time within 30 days, or a short local date when older (P-06). */
export function formatPushTime(at: number, relative: (ms: number) => string, now = Date.now()): string {
  if (now - at > THIRTY_DAYS_MS) {
    return new Date(at).toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
  }
  return relative(at)
}
