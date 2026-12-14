import { normalizePriority, normalizeSize, type BoardLaneKey } from './queue.ts'
import type { Bot, Task, TaskPriority, TaskSize } from './types.ts'

export interface TaskSearchOptions {
  bots: readonly Bot[]
  priorityLabel?: (priority: TaskPriority) => string
  sizeLabel?: (size: TaskSize) => string
}

export interface BoardSearchState {
  active: boolean
  /** Top-level card IDs whose own fields match the query directly. */
  directCardIds: ReadonlySet<string>
  /** Parent card ID -> set of matching subtask IDs under that parent. */
  matchedSubtasksByParent: ReadonlyMap<string, ReadonlySet<string>>
}

export interface SearchScrollTarget {
  kind: 'subtask' | 'card'
  taskId: string
  parentId?: string
}

export const MOBILE_TAB_ORDER: readonly BoardLaneKey[] = ['todo', 'doing', 'verify', 'design', 'merge', 'done'] as const

/**
 * Strips surrounding whitespace and leading `#` / `＃` prefixes for tolerant task ID matching
 * (e.g. " 306 ", "#306", "#T-306", "t-306", "T306").
 */
export function normalizeTaskIdQuery(query: string): string {
  return query.trim().replace(/^[#＃]+\s*/, '').toLowerCase()
}

/**
 * Matches a task ID such as "T-306" against queries with or without the "T-" prefix,
 * in any case, ignoring surrounding whitespace and leading "#" prefixes.
 */
export function matchesTaskId(taskId: string, query: string): boolean {
  const term = normalizeTaskIdQuery(query)
  if (!term) return false
  const idLower = taskId.toLowerCase()
  if (idLower.includes(term)) return true
  const compactTerm = term.replace(/[\s\-–—]+/g, '')
  if (/^[a-z]+\d+$/.test(compactTerm)) {
    return idLower.replace(/-/g, '').includes(compactTerm)
  }
  return false
}

/**
 * True when the query refers directly to this task's exact ID (e.g. "306", "T-306", "t-306", "#306", "#T-306", "t306").
 */
export function isExactTaskIdMatch(taskId: string, query: string): boolean {
  const term = normalizeTaskIdQuery(query)
  if (!term) return false
  const idLower = taskId.toLowerCase()
  const idCompact = idLower.replace(/-/g, '')
  const idNumber = idLower.replace(/^[a-z]+-/, '')
  const compactTerm = term.replace(/[\s\-–—]+/g, '')
  return idLower === term || idNumber === term || idCompact === compactTerm
}

/**
 * Matches a single task against the board search query: tolerant task ID plus title,
 * branch, assignee, flags, labels, priority, and difficulty.
 */
export function matchesTaskSearch(task: Task, query: string, options: TaskSearchOptions): boolean {
  const term = query.trim().toLowerCase()
  if (!term) return true
  if (matchesTaskId(task.id, query)) return true
  const assignee = options.bots.find((b) => b.id === task.botId)
  const priority = normalizePriority(task.priority)
  const size = normalizeSize(task.size)
  const fields = [
    task.id,
    task.title,
    task.branch,
    assignee?.name,
    ...task.flags,
    ...(task.labels ?? []),
    options.priorityLabel ? options.priorityLabel(priority) : priority,
    options.sizeLabel ? options.sizeLabel(size) : size,
  ]
  return fields.filter(Boolean).join(' ').toLowerCase().includes(term)
}

/**
 * Indexes search matches across top-level board cards and their folded subtasks so a matching
 * subtask keeps its parent card visible, auto-expands the parent fold, and highlights the child row.
 */
export function buildBoardSearchState(
  cards: readonly Task[],
  subtasks: ReadonlyMap<string, Task[]>,
  query: string,
  options: TaskSearchOptions,
): BoardSearchState {
  const directCardIds = new Set<string>()
  const matchedSubtasksByParent = new Map<string, Set<string>>()
  if (!query.trim()) {
    return { active: false, directCardIds, matchedSubtasksByParent }
  }
  for (const card of cards) {
    if (matchesTaskSearch(card, query, options)) {
      directCardIds.add(card.id)
    }
    const children = subtasks.get(card.id)
    if (!children?.length) continue
    let hits: Set<string> | undefined
    for (const child of children) {
      if (matchesTaskSearch(child, query, options)) {
        if (!hits) {
          hits = new Set<string>()
          matchedSubtasksByParent.set(card.id, hits)
        }
        hits.add(child.id)
      }
    }
  }
  return { active: true, directCardIds, matchedSubtasksByParent }
}

/**
 * Picks the primary search match to scroll into view, preferring exact ID hits and matched subtasks.
 */
export function findSearchScrollTarget(
  visibleCards: readonly Task[],
  subtasks: ReadonlyMap<string, Task[]>,
  searchState: BoardSearchState,
  query: string,
): SearchScrollTarget | null {
  if (!searchState.active) return null

  for (const card of visibleCards) {
    const hits = searchState.matchedSubtasksByParent.get(card.id)
    if (!hits?.size) continue
    for (const child of subtasks.get(card.id) ?? []) {
      if (hits.has(child.id) && isExactTaskIdMatch(child.id, query)) {
        return { kind: 'subtask', taskId: child.id, parentId: card.id }
      }
    }
  }

  for (const card of visibleCards) {
    if (searchState.directCardIds.has(card.id) && isExactTaskIdMatch(card.id, query)) {
      return { kind: 'card', taskId: card.id }
    }
  }

  for (const card of visibleCards) {
    const hits = searchState.matchedSubtasksByParent.get(card.id)
    if (!hits?.size) continue
    for (const child of subtasks.get(card.id) ?? []) {
      if (hits.has(child.id)) {
        return { kind: 'subtask', taskId: child.id, parentId: card.id }
      }
    }
  }

  for (const card of visibleCards) {
    if (searchState.directCardIds.has(card.id)) {
      return { kind: 'card', taskId: card.id }
    }
  }

  return null
}

/**
 * Picks the mobile tab that holds the best match for an active search query so mobile search
 * never stalls on an empty tab when the hit lives in another column.
 */
export function findBestMobileTab(
  mobileTabs: Record<BoardLaneKey, readonly Task[]>,
  activeTab: BoardLaneKey,
  subtasks: ReadonlyMap<string, Task[]>,
  searchState: BoardSearchState,
  query: string,
): BoardLaneKey | null {
  if (!searchState.active) return null

  const hasExactInTab = (tab: BoardLaneKey) =>
    mobileTabs[tab].some((card) => {
      if (searchState.directCardIds.has(card.id) && isExactTaskIdMatch(card.id, query)) return true
      const hits = searchState.matchedSubtasksByParent.get(card.id)
      if (!hits?.size) return false
      return (subtasks.get(card.id) ?? []).some((child) => hits.has(child.id) && isExactTaskIdMatch(child.id, query))
    })

  if (hasExactInTab(activeTab)) return activeTab
  for (const tab of MOBILE_TAB_ORDER) {
    if (hasExactInTab(tab)) return tab
  }

  if (mobileTabs[activeTab].length > 0) return activeTab
  for (const tab of MOBILE_TAB_ORDER) {
    if (mobileTabs[tab].length > 0) return tab
  }

  return null
}
