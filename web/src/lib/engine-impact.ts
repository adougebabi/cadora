import type { Task } from './types'

export function blockedTasks(tasks: Task[], spaceId: string, engine: { name: string }) {
  return tasks.filter(t => t.state === 'parked' && t.quotaTarget?.spaceId === spaceId && t.quotaTarget.name === engine.name).length
}
