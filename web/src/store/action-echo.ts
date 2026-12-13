import type { QueryClient } from '@tanstack/react-query'
import type { Message } from '@/lib/types'
import { nextLocalId, useOutbox } from './outbox.ts'

// T-103 returns the task, not the message. Mirror its wording only until history arrives.
export const actionLines: Record<string, string> = {
  retry: '任务重试吧',
  merge: '合并吧',
  approve: '我看过了，通过',
  pause: '先暂停一下',
  resume: '继续做吧',
  reopen: '重新打开再做一轮',
}

export function assignmentLine(botId: string) {
  return botId === 'auto' ? '交给 bot 池吧，轮到时谁能接谁来做' : '改派给你来做吧'
}

interface Echo {
  projectId?: string
  taskId: string
  line?: string
  to?: string
  decisionId?: string
}

// A different action on the same task (e.g. resume after pause) starts a new sequence.
const recent = new Map<string, { key: string; request: Promise<unknown> }>()

export function withActionEcho<T>(qc: QueryClient, echo: Echo, run: () => Promise<T>): Promise<T> {
  const { projectId, taskId, line, to } = echo
  if (!projectId || !line) return run()
  const conversationId = 'group:' + projectId
  const text = taskId + ' ' + line
  const scope = JSON.stringify([conversationId, taskId])
  const key = JSON.stringify([line, to, echo.decisionId])
  const previous = recent.get(scope)
  if (previous?.key === key) return previous.request as Promise<T>

  const history = qc.getQueryData<Message[]>(['messages', conversationId])
  const id = nextLocalId()
  const outbox = useOutbox.getState()
  outbox.add({
    id, conversationId, taskId, text, to, at: Date.now(), status: 'sending',
    baseServerIds: new Set(history?.map(m => m.id)),
  })
  const request = Promise.resolve().then(run).then(result => {
    outbox.accept(conversationId, id)
    return result
  }, error => {
    const reason = error instanceof Error && error.message && error.message !== 'Failed to fetch'
      ? error.message : '网络连接中断，请检查网络后重试'
    outbox.markFailed(conversationId, id, reason)
    throw error
  }).finally(() => {
    // Cover a second click even when the server responds between clicks.
    setTimeout(() => {
      if (recent.get(scope)?.request === request) recent.delete(scope)
    }, 500)
  })
  recent.set(scope, { key, request })
  return request
}
