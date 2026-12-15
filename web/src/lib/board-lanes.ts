import { BOARD_LANES, type BoardLane, type BoardLaneKey } from './queue.ts'
import { demoStorageKey } from '../mock/config.ts'

export type ToggleableLaneKey = 'merge' | 'done' | 'canceled'

export const TOGGLEABLE_LANES: readonly ToggleableLaneKey[] = ['merge', 'done', 'canceled'] as const

export type BoardLaneVisibility = Record<ToggleableLaneKey, boolean>

export const DEFAULT_BOARD_LANE_VISIBILITY: BoardLaneVisibility = {
  merge: false,
  canceled: false,
  done: false,
}

export const BOARD_LANES_STORAGE_KEY = demoStorageKey('cadora.board.lanes.v1')

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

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

function sanitizeVisibility(raw: unknown): BoardLaneVisibility {
  if (!isRecord(raw)) return { ...DEFAULT_BOARD_LANE_VISIBILITY }
  // A saved "design" entry from before the design column was removed is ignored.
  return {
    merge: raw.merge === true,
    canceled: raw.canceled === true,
    done: raw.done === true,
  }
}

function readAllProjects(storage: StorageLike | null): Record<string, BoardLaneVisibility> {
  if (!storage) return {}
  try {
    const raw = storage.getItem(BOARD_LANES_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return {}
    const out: Record<string, BoardLaneVisibility> = {}
    for (const [pid, entry] of Object.entries(parsed)) {
      if (pid) out[pid] = sanitizeVisibility(entry)
    }
    return out
  } catch {
    return {}
  }
}

export function loadBoardLaneVisibility(
  projectId: string,
  storage: StorageLike | null = defaultStorage(),
): BoardLaneVisibility {
  if (!projectId) return { ...DEFAULT_BOARD_LANE_VISIBILITY }
  const all = readAllProjects(storage)
  return all[projectId] ? { ...all[projectId] } : { ...DEFAULT_BOARD_LANE_VISIBILITY }
}

export function saveBoardLaneVisibility(
  projectId: string,
  visibility: BoardLaneVisibility,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!projectId || !storage) return
  try {
    const all = readAllProjects(storage)
    all[projectId] = sanitizeVisibility(visibility)
    storage.setItem(BOARD_LANES_STORAGE_KEY, JSON.stringify(all))
  } catch {
    /* storage may be unavailable or full; in-memory state still works for this session */
  }
}

export function toggleBoardLane(
  visibility: BoardLaneVisibility,
  laneKey: ToggleableLaneKey,
): BoardLaneVisibility {
  return { ...visibility, [laneKey]: !visibility[laneKey] }
}

export function isToggleableLane(laneKey: BoardLaneKey): laneKey is ToggleableLaneKey {
  return laneKey === 'merge' || laneKey === 'done' || laneKey === 'canceled'
}

export function visibleBoardLanes(visibility: BoardLaneVisibility): readonly BoardLane[] {
  return BOARD_LANES.filter((lane) => !isToggleableLane(lane.key) || visibility[lane.key])
}

/**
 * A collapsed `merge` lane holding failed or blocked tasks puts a red dot on its toggle, so folding
 * a column never hides a problem (T-191 C4). `problems` counts those tasks; the done lane never reminds.
 */
export function hasHiddenLaneReminder(
  laneKey: ToggleableLaneKey,
  open: boolean,
  problems: number,
): boolean {
  return !open && problems > 0 && laneKey !== 'done'
}
