import { BOARD_LANES, boardCards, laneCards, needsIntervention, subtasksByParent, type BoardLaneKey } from './queue.ts'
import type { Task } from './types.ts'

export type BoardStatusFilterKey = 'all' | 'intervention' | 'running'

export interface BoardCounts {
  /** Sum of all canonical board lanes (todo + design + doing + verify + merge + done). */
  all: number
  /** Cards matching needsIntervention from the same filtered card set. */
  intervention: number
  /** Matches the 进行中 (doing) column header count. */
  running: number
  /** Per-lane counts shared by PC column headers, PC lane toggles, and mobile tabs. */
  lanes: Record<BoardLaneKey, number>
}

export const EMPTY_BOARD_COUNTS: BoardCounts = {
  all: 0,
  intervention: 0,
  running: 0,
  lanes: {
    todo: 0,
    design: 0,
    doing: 0,
    verify: 0,
    merge: 0,
    canceled: 0,
    done: 0,
  },
}

/** Groups a filtered top-level board card list into the canonical board lanes. */
export function groupTasksByLane(cards: readonly Task[]): Record<BoardLaneKey, Task[]> {
  return Object.fromEntries(
    BOARD_LANES.map((lane) => [lane.key, laneCards(cards, lane.key)]),
  ) as Record<BoardLaneKey, Task[]>
}

/**
 * Computes every board count (top status pills, toggleable lane pills, PC column headers, and mobile lane tabs)
 * from the same filtered lane buckets so PC and mobile never diverge.
 *
 * When a status chip filter is active, `lanes` holds the post-status-filter buckets shown in columns while
 * `statusLanes` holds the pre-status-filter buckets (after search and label filters) so segment counts stay accurate.
 */
export function computeBoardCounts(
  lanes: Record<BoardLaneKey, readonly Task[]>,
  statusLanes: Record<BoardLaneKey, readonly Task[]> = lanes,
): BoardCounts {
  const laneCounts = Object.fromEntries(
    BOARD_LANES.map((lane) => [lane.key, lanes[lane.key].length]),
  ) as Record<BoardLaneKey, number>

  const statusCards = BOARD_LANES.flatMap((lane) => lane.key === 'canceled' ? [] : statusLanes[lane.key])
  return {
    all: statusCards.length,
    intervention: statusCards.filter(needsIntervention).length,
    running: statusLanes.doing.length,
    lanes: laneCounts,
  }
}

export function statusFilterCount(counts: BoardCounts, key: BoardStatusFilterKey): number {
  switch (key) {
    case 'all':
      return counts.all
    case 'intervention':
      return counts.intervention
    case 'running':
      return counts.running
  }
}

/** Total unfiltered top-level board cards (same canonical lane sum as `counts.all`). */
export function boardCardCount(tasks: readonly Task[]): number {
  const subtasks = subtasksByParent(tasks)
  return computeBoardCounts(groupTasksByLane(boardCards(tasks, subtasks))).all
}
