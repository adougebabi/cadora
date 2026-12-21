import type { Task } from './types'

export function planRejection(task: Pick<Task, 'state' | 'lastReport'>) {
  const reason = task.lastReport?.trim()
  if (!reason) return undefined

  switch (task.state) {
    case 'ready': return { status: '方案已退回，等待重试', reason }
    case 'designing': return { status: '方案已退回，正在重试', reason }
    case 'parked':
    case 'paused': return { status: '方案已退回，重试已暂停', reason }
  }
}
