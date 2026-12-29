import type { QueueEntry, Task, TaskPriority, TaskSize, TaskState } from './types.ts'
import { shortWaitReason } from './wait-reason.ts'

export type BoardLaneKey = 'todo' | 'doing' | 'verify' | 'merge' | 'done' | 'canceled'

export interface BoardLane {
  key: BoardLaneKey
  states: readonly TaskState[]
  /** Sortable lanes can be reordered by drag and pin; the rest follow the system order. */
  sortable: boolean
}

/**
 * Kanban columns, in flow order: todo / doing / verify / merge / done (I-23 keeps 验收中 as its own column).
 * There is no design column: a design task is work in progress like any other, so designing and a prototype
 * waiting for his confirmation sit in 进行中 (the card's state says which).
 */
export const BOARD_LANES: readonly BoardLane[] = [
  { key: 'todo', states: ['triage', 'ready', 'parked', 'paused'], sortable: true },
  { key: 'doing', states: ['designing', 'awaiting_approval', 'contracting', 'developing', 'integrating', 'investigating'], sortable: false },
  { key: 'verify', states: ['verifying'], sortable: false },
  { key: 'merge', states: ['awaiting_merge'], sortable: false },
  { key: 'done', states: ['done'], sortable: false },
  { key: 'canceled', states: ['canceled'], sortable: false },
] as const

/**
 * What a task's state looks like to the person. A dev task that is "ready" but still waits for its design task
 * (the prototype is being made or waits for his confirmation) is not ready for development: it shows as
 * awaiting_design, never as 待开发. The server's state is unchanged; skipDesign says which design it waits for.
 */
export type DisplayState = TaskState | 'awaiting_design' | 'planning' | 'awaiting_plan'

export function displayState(task: Pick<Task, 'id' | 'kind' | 'state' | 'skipDesign'>): DisplayState {
  if (task.kind === 'plan' && task.state === 'designing') return 'planning'
  if (task.kind === 'plan' && task.state === 'awaiting_approval') return 'awaiting_plan'
  const gate = task.skipDesign
  return task.kind === 'dev' && task.state === 'ready' && gate?.allowed && gate.devTask === task.id && !!gate.designTask ? 'awaiting_design' : task.state
}

/** The queue reason for a dev task waiting for its design: which design, and that he confirms it. */
export function awaitingDesignText(task: Pick<Task, 'id' | 'kind' | 'state' | 'skipDesign'>): string {
  return displayState(task) === 'awaiting_design' ? `等 ${task.skipDesign!.designTask} 的原型确认后再开发` : ''
}

export function queueLabel(task: Task) {
  return task.queueRank ? `队列第 ${task.queueRank} 位` : ''
}

export function queueReason(task: Task) {
  return task.waiting || (task.queueRank ? '等待槽位空出' : '')
}

export function queueText(task: Task) {
  if (task.queueWait) return ['等待中', task.waiting || task.parkedReason].filter(Boolean).join(' · ')
  const position = [queueLabel(task), task.queueReason].filter(Boolean).join(' · ')
  return [position, queueReason(task)].filter(Boolean).join('，')
}

/** Concise one-sentence queue/wait reason for cards, board, and subtask rows (T-337). */
export function cardQueueText(
  task: Pick<Task, 'queueWait' | 'queueRank' | 'queueReason' | 'waiting' | 'parkedReason' | 'quotaTarget' | 'instanceName'>
    & Partial<Pick<Task, 'id' | 'kind' | 'state' | 'skipDesign'>>,
) {
  if (task.id && task.kind && task.state) {
    const design = awaitingDesignText(task as Pick<Task, 'id' | 'kind' | 'state' | 'skipDesign'>)
    if (design) return design
  }
  const opts = {
    queueWait: task.queueWait,
    quotaTarget: task.quotaTarget,
    instanceName: task.instanceName,
  }
  if (task.queueWait) {
    return shortWaitReason(task.waiting || task.parkedReason || '', opts) || '等待中'
  }
  const position = [task.queueRank ? `队列第 ${task.queueRank} 位` : '', task.queueReason].filter(Boolean).join(' · ')
  const wait = task.waiting ? shortWaitReason(task.waiting, opts) : task.queueRank ? '等待槽位空出' : ''
  return [position, wait].filter(Boolean).join('，')
}

export function isOpenTask(task: Pick<Task, 'state'>): boolean {
  return task.state !== 'done' && task.state !== 'canceled'
}

export function sortByQueue(a: Pick<Task, 'id' | 'queuePos'>, b: Pick<Task, 'id' | 'queuePos'>): number {
  const pa = a.queuePos && a.queuePos > 0 ? a.queuePos : Number.MAX_SAFE_INTEGER
  const pb = b.queuePos && b.queuePos > 0 ? b.queuePos : Number.MAX_SAFE_INTEGER
  if (pa !== pb) return pa - pb
  return a.id.localeCompare(b.id)
}

/**
 * Sub-tasks are normally folded under their parent. A sub-task whose parent is missing (another page, deleted) still shows as a normal card.
 */
export function isFoldedSubtask(task: Pick<Task, 'parentId'>, ids: ReadonlySet<string>): boolean {
  return !!task.parentId && ids.has(task.parentId)
}

// Keep the derived lane on a display copy. A container never acquires a worker state.
type BoardCard = Task & { boardLane?: BoardLaneKey }

export function boardCards(tasks: readonly Task[], children = subtasksByParent(tasks)): BoardCard[] {
  const ids = new Set(tasks.map(t => t.id))
  // Keep active design work visible without removing it from the parent's progress or expansion.
  const isDesignCard = (task: Task) => task.kind === 'design' &&
    (task.state === 'ready' || task.state === 'designing' || task.state === 'awaiting_approval')
  return tasks.filter(t => t.state === 'canceled' || !isFoldedSubtask(t, ids) || isDesignCard(t)).map((task): BoardCard => {
    const group = children.get(task.id)
    if (task.kind !== 'parent' || task.state === 'canceled' || !group?.length) return task
    if (task.parentActivity === 'queued') return { ...task, boardLane: 'todo' }
    if (task.parentActivity === 'running') return { ...task, boardLane: 'doing' }
    return { ...task, boardLane: subtaskProgress(group).allDone && !waitingOnDeps(task) ? 'done' : 'doing' }
  })
}

/** Tasks in one lane: open lanes follow the project queue; the done lane shows the latest finished first. */
export function laneTasks(tasks: readonly Task[], key: BoardLaneKey): Task[] {
  return laneCards(boardCards(tasks), key)
}

export function laneCards(topLevel: readonly BoardCard[], key: BoardLaneKey): BoardCard[] {
  const cards = topLevel.filter(t => laneOf(t) === key)
  return cards.sort(key === 'done' || key === 'canceled' ? (a, b) => b.updatedAt - a.updatedAt : sortByQueue)
}

const laneByState = new Map(BOARD_LANES.flatMap(lane => lane.states.map(state => [state, lane.key] as const)))
const warnedStates = new Set<string>()

export function laneOf(task: Pick<BoardCard, 'state' | 'boardLane'>): BoardLaneKey | undefined {
  if (task.boardLane) return task.boardLane
  const lane = laneByState.get(task.state)
  if (!lane && task.state !== 'canceled' && !warnedStates.has(task.state)) {
    warnedStates.add(task.state)
    console.warn('未映射的任务状态，不计入运行中', task.state)
  }
  return lane
}

/** A bot is working on it right now: the 进行中 and 验收中 columns, except a prototype waiting for him. */
export function isRunningTask(task: Pick<Task, 'state'>): boolean {
  if (task.state === 'awaiting_approval') return false
  const lane = laneByState.get(task.state)
  return lane === 'doing' || lane === 'verify'
}

const projectRunningLanes = new Set<BoardLaneKey>(['doing', 'verify', 'merge'])

/** Task rows and counts shared by the project navigation, board filter and space overview. */
export function projectTaskGroups(tasks: readonly Task[]) {
  const parents = new Set(tasks.map(task => task.parentId))
  const runningParents = new Set(tasks.filter(task => task.kind === 'parent' && task.parentActivity === 'running').map(task => task.id))
  const running: Task[] = []
  const queued: Task[] = []
  for (const task of tasks) {
    if (task.parentId) {
      if (task.kind === 'parent') continue
      if (isRunningTask(task)) running.push(task)
      else if (runningParents.has(task.parentId) && (task.state === 'triage' || task.state === 'ready')) queued.push(task)
      continue
    }
    const lane = laneOf(task)
    if (task.kind === 'parent' && parents.has(task.id)) {
      if (task.parentActivity === 'queued') queued.push(task)
    } else if (lane === 'todo') queued.push(task)
    else if (lane && projectRunningLanes.has(lane)) running.push(task)
  }
  return { running, queued }
}

// Count actual work, including folded subtasks but excluding their parent container.
export function runningTaskCount(tasks: readonly Pick<Task, 'kind' | 'state'>[]) {
  return tasks.filter(task => task.kind !== 'parent' && isRunningTask(task)).length
}

/**
 * A card that needs someone to look at it even inside a collapsed column (T-191 C4): parked or paused,
 * stopped by a quota, carrying a parked reason, or with a failing check.
 */
export function hasLaneProblem(task: Pick<Task, 'state' | 'parkedReason' | 'queueWait' | 'criteria'>): boolean {
  if (task.state === 'canceled') return false
  if (task.state === 'parked' || task.state === 'paused') return true
  if (task.parkedReason || task.queueWait === 'quota') return true
  return (task.criteria ?? []).some(c => c.status === 'fail' || c.status === 'error' || c.status === 'baseline_fail')
}

export function doneTasks(tasks: readonly Task[]): Task[] {
  return laneTasks(tasks, 'done')
}

// Design prerequisites are also in deps. Among runnable siblings keep manual queue order.
function executionOrder(tasks: Task[]) {
  const pending = new Map(tasks.sort(sortByQueue).map(task => [task.id, task]))
  const ordered: Task[] = []
  while (pending.size) {
    let next: Task | undefined
    for (const task of pending.values()) {
      if (task.deps?.some(id => pending.has(id))) continue
      next = task
      break
    }
    // A cycle must not hide the remaining rows.
    if (!next) return [...ordered, ...pending.values()]
    ordered.push(next)
    pending.delete(next.id)
  }
  return ordered
}

export function subtasksByParent(tasks: readonly Task[]): Map<string, Task[]> {
  const out = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!t.parentId) continue
    const list = out.get(t.parentId)
    if (list) list.push(t)
    else out.set(t.parentId, [t])
  }
  for (const [id, list] of out) out.set(id, executionOrder(list))
  return out
}

export interface SubtaskProgress {
  done: number
  total: number
  allDone: boolean
}

export function subtaskProgress(subtasks: readonly Pick<Task, 'state'>[]): SubtaskProgress {
  const total = subtasks.filter(t => t.state !== 'canceled').length
  const done = subtasks.filter(t => t.state === 'done').length
  return { done, total, allDone: subtasks.length > 0 && done === total }
}

export function needsIntervention(task: Pick<Task, 'state'>) {
  return ['parked', 'paused', 'awaiting_approval'].includes(task.state)
}

type SubtaskStatus = Pick<Task, 'state' | 'queueWait' | 'parkedReason' | 'waiting' | 'quotaTarget' | 'instanceName'>

export function isBlockedSubtask(task: SubtaskStatus) {
  return isOpenTask(task) && (needsIntervention(task) || task.queueWait === 'quota' || !!task.parkedReason)
}

export function blockedReason(task: SubtaskStatus) {
  if (task.state === 'canceled') {
    const why = task.parkedReason?.trim()
    return why ? '已取消：' + shortWaitReason(why) : ''
  }
  if (task.state === 'parked' && !task.parkedReason && !task.waiting) return '已停下，未记录原因'
  return shortWaitReason(task.waiting || task.parkedReason || '', {
    queueWait: task.queueWait,
    quotaTarget: task.quotaTarget,
    instanceName: task.instanceName,
  })
}

export function summarizeSubtasks(subtasks: readonly (SubtaskStatus & Pick<Task, 'priority' | 'size'>)[]) {
  const counts = { small: 0, medium: 0, large: 0 }
  const priorities = new Set<TaskPriority>()
  let blocked = false
  for (const child of subtasks) {
    counts[normalizeSize(child.size)]++
    priorities.add(normalizePriority(child.priority))
    if (isBlockedSubtask(child)) blocked = true
  }
  const highest = (['high', 'medium', 'low'] as const).find(level => priorities.has(level))
  const complete = subtaskProgress(subtasks).allDone
  const status = complete ? 'done' : blocked ? 'blocked' : 'active'
  return { counts, highest, status } as const
}

export type ParentSummary = NonNullable<ReturnType<typeof parentSummary>>

// Only the server can verify prerequisites outside the displayed group.
function waitingOnDeps(task: Task) {
  return task.kind === 'parent' && task.deps?.length && task.state !== 'done'
}

export function parentSummary(task: Task, subtasks: readonly Task[] = []) {
  if (task.kind !== 'parent' && !subtasks.length) return undefined
  const summary = summarizeSubtasks(subtasks)
  if (task.parentActivity === 'queued') return { ...summary, status: 'queued' as const }
  if (task.parentActivity === 'running' || (summary.status === 'done' && waitingOnDeps(task))) {
    return { ...summary, status: 'active' as const }
  }
  return summary
}

export function normalizePriority(priority?: TaskPriority): TaskPriority {
  if (priority === 'high' || priority === 'medium' || priority === 'low') return priority
  return 'medium'
}

export function normalizeSize(size?: TaskSize): TaskSize {
  if (size === 'small' || size === 'medium' || size === 'large') return size
  return 'medium'
}

/**
 * Translates a 0-based target index within a single board lane into the 1-based project-wide
 * queue payload expected by POST /api/v1/tasks/{id}/move.
 */
export function computeMovePayload(
  allTasks: readonly Task[],
  laneKey: BoardLaneKey,
  taskId: string,
  targetLaneIndex: number,
  visibleLane = laneTasks(allTasks, laneKey),
): { top?: boolean; position?: number } {
  if (targetLaneIndex <= 0) return { top: true }
  const openOthers = allTasks.filter((t) => isOpenTask(t) && t.kind !== 'parent' && t.id !== taskId).sort(sortByQueue)
  const laneOthers = visibleLane.filter((t) => !t.queueWait && t.kind !== 'parent' && t.id !== taskId)
  if (laneOthers.length === 0) return { top: true }

  if (targetLaneIndex < laneOthers.length) {
    const before = laneOthers[targetLaneIndex]
    const idx = openOthers.findIndex((t) => t.id === before.id)
    return idx >= 0 ? { position: idx + 1 } : { top: true }
  }

  const after = laneOthers[laneOthers.length - 1]
  const idx = openOthers.findIndex((t) => t.id === after.id)
  return idx >= 0 ? { position: idx + 2 } : { position: openOthers.length + 1 }
}

/** Pure optimistic reorder matching internal/store/queue.go MoveTask. */
export function applyMoveToTasks(
  tasks: readonly Task[],
  taskId: string,
  input: { position?: number; top?: boolean },
): Task[] {
  const moving = tasks.find((t) => t.id === taskId)
  if (!moving || moving.kind === 'parent' || !isOpenTask(moving)) return [...tasks]

  const openOthers = tasks.filter((t) => isOpenTask(t) && t.kind !== 'parent' && t.id !== taskId).sort(sortByQueue)
  const to = input.top ? 1 : Math.max(1, Math.floor(input.position ?? 1))
  const insertIdx = Math.min(to - 1, openOthers.length)
  const nextOpen = [...openOthers.slice(0, insertIdx), moving, ...openOthers.slice(insertIdx)]
  let rank = 0
  const updates = new Map<string, Task>()
  nextOpen.forEach((t, i) => {
    const queueRank = t.queueRank && !t.queueWait ? ++rank : undefined
    const queueReason = t.id === taskId && queueRank ? '手动调整顺序' : t.queueReason
    if (t.queuePos !== i + 1 || t.queueRank !== queueRank || t.queueReason !== queueReason) {
      updates.set(t.id, { ...t, queuePos: i + 1, queueRank, queueReason })
    }
  })
  return tasks.map(t => updates.get(t.id) ?? t)
}

/** Computes the 0-based target slot index from card vertical centers and pointer Y relative to list top. */
export function computeDropSlotIndex(centers: readonly number[], y: number): number {
  if (centers.length === 0) return 0
  const next = centers.findIndex((center, i) => i < centers.length - 1 && y < (center + centers[i + 1]) / 2)
  return next < 0 ? centers.length - 1 : next
}

/** A move can change the wait reason even when a task keeps its board position. */
export function mergeQueuePositions(tasks: readonly Task[], queue: readonly QueueEntry[]): Task[] {
  const entries = new Map(queue.map(entry => [entry.id, entry]))
  return tasks.map(t => {
    const entry = entries.get(t.id)
    if (!entry) return t
    const { queuePos, queueRank, queueReason, queueWait, waiting } = entry
    if (t.queuePos === queuePos && t.queueRank === queueRank && t.waiting === waiting && t.queueReason === queueReason && t.queueWait === queueWait) return t
    return { ...t, queuePos, queueRank, queueReason, queueWait, waiting }
  })
}

export function isQueued(task: Task) {
  return (task.queueRank ?? 0) > 0 && !task.queueWait
}

export function readyQueue(tasks: Task[]) {
  return tasks.filter(isQueued).sort((a, b) => a.queueRank! - b.queueRank!)
}

export function projectActivity(tasks: Task[]) {
  const ready = readyQueue(tasks)
  const next = ready.find(isOpenTask)
  return {
    running: runningTaskCount(tasks),
    queued: ready.length,
    next: next && { id: next.id, title: next.title },
  }
}

export function formatActivityCount(activity?: { running?: number; queued?: number }) {
  const { running, queued } = activity ?? {}
  return [running && running + ' 运行中', queued && queued + ' 排队'].filter(Boolean).join(' · ')
}
