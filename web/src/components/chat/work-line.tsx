import type { ReactNode } from 'react'
import { ArrowRight, GitCommitHorizontal, MessageSquareReply } from 'lucide-react'
import { MemberAvatar } from '@/components/bot/avatar'
import type { Bot } from '@/lib/types'
import { cn } from '@/lib/utils'

/** A member's short name as group chat shows it: 「刻度」, not 「刻度 Bot」. */
export const shortBotName = (name: string) => name.replace(/ Bot$/, '')

/**
 * Cadora Channels G01 / G03 「任务交接」: one grey row under a work message — what moved, to whom, and how far it got.
 * `from` is plain text before the arrow (a member or a task), `to` the member who has it now.
 */
export function HandoffBar({ children, to, toLabel, status, progress, className }: {
  children?: ReactNode
  to?: Bot
  /** Name when the member is unknown to this project (deleted, or a label from the run). */
  toLabel?: string
  status?: ReactNode
  progress?: { done: number; total: number }
  className?: string
}) {
  const name = to ? shortBotName(to.name) : toLabel
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : undefined
  return (
    <div data-handoff="" className={cn('iris-handoff', className)}>
      <MessageSquareReply className="iris-handoff-icon" aria-hidden />
      {children}
      {name && <>
        <ArrowRight className="iris-handoff-arrow" aria-label="交给" />
        {to && <MemberAvatar bot={to} size={20} />}
        <b className="truncate">{name}</b>
      </>}
      {status && <span className="shrink-0">{status}</span>}
      {progress && pct != null && <>
        <span role="progressbar" aria-label="进度" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="iris-handoff-meter">
          <i style={{ inlineSize: `${pct}%` }} />
        </span>
        <span className="shrink-0 tabular-nums">{progress.done} / {progress.total}</span>
      </>}
    </div>
  )
}

/** Cadora Channels G01 「提交统计」: files changed, lines added / removed, then the row's own links. */
export function CommitStats({ files, added, deleted, children }: { files: number; added?: number; deleted?: number; children?: ReactNode }) {
  return (
    <div data-commit-stats="" className="iris-commit-stats">
      <GitCommitHorizontal className="iris-commit-stats-icon" aria-hidden />
      <span>{files} 个文件</span>
      {added != null && <span className="text-(--ui-success-ink) tabular-nums">+{added.toLocaleString('en-US')}</span>}
      {deleted != null && <span className="text-(--ui-danger-ink) tabular-nums">−{deleted.toLocaleString('en-US')}</span>}
      {children && <><span aria-hidden className="iris-commit-stats-rule" />{children}</>}
    </div>
  )
}

/** The sentence of a work message (派工, 提交): open text in the flow of the chat, no bubble (G01 / G03). */
export function WorkText({ children }: { children: ReactNode }) {
  return <p data-work-text="" className="iris-work-text">{children}</p>
}
