import type { ReactNode } from 'react'
import type { AcceptanceResult, Task } from '@/lib/types'
import { ChevronRight, ChevronDown } from 'lucide-react'
import { summarize, processGroups } from './summary-rules'

export function Processes<T extends { id: string; taskId?: string }>({
  updates,
  tasks,
  pinned,
  filtered,
  render,
  release,
}: {
  updates: T[]
  tasks: Map<string, Task>
  pinned: Set<string>
  filtered: boolean
  render: (entry: T) => ReactNode
  release: () => void
}) {
  const groups = processGroups(updates, tasks, pinned, filtered)
  return (
    <div className="chat-processes">
      {groups.map(({ entries, fold }) => {
        const first = entries[0]
        const list = <ol aria-label="协作记录">{entries.map(render)}</ol>
        return fold && entries.length > 1 ? (
          <details key={first.id} data-status-process onToggle={release}>
            <summary onClick={release}>
              <ChevronDown size={15} />
              {first.taskId} · {entries.length} 条协作记录
            </summary>
            {list}
          </details>
        ) : (
          <div key={first.id}>{list}</div>
        )
      })}
    </div>
  )
}

export function Brief({
  result,
  chip,
  recipient,
  open,
  merged,
}: {
  result: AcceptanceResult
  chip: ReactNode
  recipient: ReactNode
  open: () => void
  merged?: string
}) {
  const items = result.items ?? []
  const ok = items.filter((i) => i.passed && i.status !== 'skip').length
  const errors = items.filter((i) => !i.passed && i.status === 'error').length
  const failed = items.filter(
    (i) => !i.passed && !['unverified', 'skip', 'baseline_fail', 'error'].includes(i.status ?? ''),
  ).length
  const remaining = items.length - ok - failed - errors
  const round = result.reworkCount
  return (
    <div className="chat-brief" data-acceptance={result.state}>
      <div>
        {chip} {summarize(result)}
        {result.state === 'failed' && recipient ? <> 已退回给 {recipient} 修复。</> : null}
        {merged ? ' 已合并至 ' + merged + '。' : ''}
      </div>
      <button type="button" onClick={open} aria-label="打开完整验收报告">
        <span>{ok} 项通过</span>
        {failed > 0 && <span className="chat-warning">{failed} 项未通过</span>}
        {errors > 0 && <span className="chat-warning">{errors} 项检查出错</span>}
        {remaining > 0 && <span>{remaining} 项其他状态</span>}
        {!!round && !!recipient && (
          <span>{result.state === 'failed' ? '第 ' + round + ' 次打回' : '复验'}</span>
        )}
        <ChevronRight size={15} />
      </button>
    </div>
  )
}
