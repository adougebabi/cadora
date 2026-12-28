import { Hourglass, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { formatElapsed } from '@/lib/acceptance'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardEyebrow, ChatCardTitle } from './card'

/** Seconds since `start`, ticking once a second. */
function useElapsedSeconds(start: number) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return Math.max(0, Math.floor((now - start) / 1000))
}

/** 已运行 6 分 05 秒: one wording for every running card (development, design, acceptance). */
export function RunTimer({ start, className }: { start: number; className?: string }) {
  const seconds = useElapsedSeconds(start)
  return (
    <span data-run-timer="" className={cn('inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums', className)}>
      <Hourglass className="size-3.5" aria-hidden />已运行 {formatElapsed(seconds)}
    </span>
  )
}

export type RunningProgress = { label: string; done?: number; total?: number }

/**
 * Cadora Iris 运行中卡片 (16 对话卡片: 开发中 / 设计中 / 验收中): source and state, title,
 * a line of what is happening, a progress inset, and the one action that fits the stage.
 * Wording, stage data and queries stay with the caller.
 */
export function RunningCard({ icon, eyebrow, title, description, progress, startedAt, action, ...props }: {
  icon: LucideIcon
  eyebrow: ReactNode
  title: ReactNode
  description?: ReactNode
  progress?: RunningProgress
  startedAt: number
  action?: ReactNode
  'data-slot'?: string
}) {
  const ratio = progress?.total ? Math.min(1, Math.max(0, (progress.done ?? 0) / progress.total)) : undefined
  return (
    <ChatCard data-running-card="" {...props}>
      <div className="flex min-w-0 items-center gap-(--ui-space-8)">
        <ChatCardEyebrow icon={icon} tone="primary">{eyebrow}</ChatCardEyebrow>
        <RunTimer start={startedAt} className="ms-auto" />
      </div>
      <ChatCardTitle>{title}</ChatCardTitle>
      {description && <p className="text-(length:--ui-text-3) text-(--ui-ink-2) [overflow-wrap:anywhere]">{description}</p>}
      {progress && (
        <div className="iris-running-progress" role="group" aria-label="进度">
          <div className="flex min-w-0 items-center justify-between gap-(--ui-space-8)">
            <span className="min-w-0 truncate">{progress.label}</span>
            {progress.total ? <span className="shrink-0 tabular-nums">{Math.min(progress.done ?? 0, progress.total)} / {progress.total}</span> : null}
          </div>
          <div className="iris-running-bar" role="progressbar" aria-label={progress.label}
            aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.total ? progress.done ?? 0 : undefined}>
            <span data-indeterminate={ratio == null || undefined} style={ratio == null ? undefined : { inlineSize: `${ratio * 100}%` }} />
          </div>
        </div>
      )}
      {action && <div className="flex justify-end">{action}</div>}
    </ChatCard>
  )
}
