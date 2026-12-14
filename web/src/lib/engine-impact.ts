import type { Task } from './types'

/** Open tasks held by this engine's limit or local pause: the server names the engine in quotaTarget
 * for parked tasks and for queued ones the scheduler skips (T-306). */
export function blockedTasks(tasks: Task[], spaceId: string, engine: { name: string }) {
  return tasks.filter(t => t.state !== 'done' && t.state !== 'canceled' && t.quotaTarget?.spaceId === spaceId && t.quotaTarget.name === engine.name).length
}
