import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TaskChip } from '@/components/chat/thinking'
import { useResetQuota, useSpaces } from '@/lib/queries'
import {
  engineLimitStatusLabel,
  formatLimitRecovery,
  formatLimitTriggerText,
  summarizeLimitReason,
  uniqueBlockedTaskCount,
  type LimitedEngineImpact,
} from '@/lib/engine-impact'
import { cn } from '@/lib/utils'
import { ChevronDown, Clock, History, Settings, TriangleAlert, X } from 'lucide-react'
import { isApiEngineName, type Bot, type Space, type Task } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingFullDateTime, formatBeijingTime, replaceUtcWithBeijing } from '@/lib/wait-reason'

type Engine = Space['engines'][number]

export function ResetButton({ spaceId, name, localPause, instanceId }: { instanceId?: string; spaceId: string; name: string; localPause?: boolean }) {
  const action = useResetQuota()
  const submit = async () => {
    try {
      await action.mutateAsync({ id: spaceId, engine: instanceId ?? name })
      toast.success(localPause ? '已解除本地暂停，任务会重新排队' : '已取消额度限制')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '未能解除限制')
    }
  }
  return (
    <Button type="button" size="touch" disabled={action.isPending} onClick={submit}>
      {action.isPending ? '提交中…' : localPause ? '解除本地暂停' : '解除额度限制'}
    </Button>
  )
}

export function EngineLimit({ engine, spaceId, spaceName, instanceName, compact }: { compact?: boolean; instanceName?: string; spaceId: string; spaceName?: string; engine: Engine }) {
  const { name, limitReason, limitReset, until = 0 } = engine
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (until <= now) return
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, until - Date.now())))
    return () => window.clearTimeout(timeout)
  }, [until, now])

  const time = until > now ? formatBeijingDateTime(until) : ''
  const limited = engine.state === 'limited'
  const label = engine.localPause ? '本地暂停'
    : engine.limitSource === 'auth' || engine.limitSource === 'api_auth' ? '鉴权失败'
    : '额度受限'
  if (!limited) return null
  return (
    <div role="status" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5">
      <dt className="shrink-0"><TriangleAlert className="mt-0.5 size-4 text-warning" aria-hidden /><span className="sr-only">引擎状态</span></dt>
      <dd className="min-w-0 flex-1 space-y-2 tabular-nums [overflow-wrap:anywhere]">
        {!compact && <p className="font-medium">{spaceName && spaceName + ' · '}{instanceName ?? name} · {label}</p>}
        <p>{replaceUtcWithBeijing(limitReason || '暂停原因未记录')}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{time ? isApiEngineName(name) ? `可在 ${time} 后手动重试` : limitReset ? `预计 ${time} 重置后重试` : `${time} 后重试`
            : '下次重试时间未知，等待重新检测'}</p>
          <div className="ml-auto"><ResetButton spaceId={spaceId} name={name} instanceId={engine.instanceId} localPause={engine.localPause} /></div>
        </div>
        {!!engine.probeAt && (
          <p className="text-xs text-muted-foreground">
            每分钟自动探测，可用后自动解除{engine.probeAt > now && `，下次 ${formatBeijingTime(engine.probeAt)}`}
            {engine.probeNote && `；上次：${replaceUtcWithBeijing(engine.probeNote)}`}
          </p>
        )}
      </dd>
    </div>
  )
}

export function EngineLog({ space }: { space: Space }) {
  const entries = space.engines.flatMap(engine =>
    (engine.resets ?? []).map(record => ({ engine, record }))
  ).sort((a, b) => b.record.at - a.record.at)
  if (!entries.length) return null
  return (
    <div>
      <dt className="sr-only">历史记录</dt>
      <dd>
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-muted-foreground hover:text-foreground">
            <History className="size-4" aria-hidden />引擎日志（{entries.length}）
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="divide-y text-xs tabular-nums [overflow-wrap:anywhere]">
            {entries.map(({ engine, record: r }) => (
              <li key={engine.name + r.id} className="space-y-1 py-2">
                <p>{engine.name} · {r.user} 于 {formatBeijingFullDateTime(r.at)} 解除{r.localPause ? '本地暂停' : '额度限制'}</p>
                {r.canceledBy && <p>{r.canceledBy} 于 {formatBeijingFullDateTime(r.canceledAt!)} 撤销了该记录</p>}
              </li>
            ))}
          </ul>
        </details>
      </dd>
    </div>
  )
}

export function EngineImpact({ engine, count, spaceName }: { engine: Engine; count?: number; spaceName?: string }) {
  if (engine.state !== 'limited' || !count) return null
  return <p className="text-[13px] text-warning [overflow-wrap:anywhere]">{spaceName && spaceName + ' · '}{engine.name} {engine.localPause ? '本地暂停' : '受限'}，{count} 个任务无法派工</p>
}

function PopoverOverrideButton({ spaceId, name, instanceId, localPause }: { spaceId: string; name: string; instanceId?: string; localPause?: boolean }) {
  const action = useResetQuota()
  const submit = async () => {
    try {
      await action.mutateAsync({ id: spaceId, engine: instanceId ?? name })
      toast.success(localPause ? '已解除本地暂停，任务会重新排队' : '已取消额度限制')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '未能解除限制')
    }
  }
  return (
    <button
      type="button"
      disabled={action.isPending}
      aria-busy={action.isPending || undefined}
      onClick={submit}
      className="inline-flex min-h-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 px-2.5 text-xs font-medium whitespace-nowrap text-primary outline-none transition-colors select-none hover:bg-primary/15 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.97] disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-3.5 [@media(pointer:coarse)]:text-[13px]"
    >
      {action.isPending ? '提交中…' : localPause ? '解除本地暂停' : '解除限制'}
    </button>
  )
}

function ImpactSection({
  impact,
  bots,
  now,
  showEngineHeader,
  showAutoHint,
  onSelectTask,
}: {
  impact: LimitedEngineImpact
  bots: Bot[]
  now: number
  showEngineHeader: boolean
  showAutoHint: boolean
  onSelectTask: (task: Task) => void
}) {
  const { spaceId, spaceName, engine, tasks } = impact
  const statusLabel = engineLimitStatusLabel(engine)
  const reason = summarizeLimitReason(engine)
  const recovery = formatLimitRecovery(engine, now)
  const botById = useMemo(() => new Map(bots.map(b => [b.id, b])), [bots])

  return (
    <div className="flex flex-col gap-3">
      {showEngineHeader && (
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground [overflow-wrap:anywhere]">
          <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
          <span>{spaceName && `${spaceName} · `}{engine.name} {statusLabel}</span>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-[11.5px] font-medium text-muted-foreground tabular-nums">受限任务（{tasks.length}）</span>
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {tasks.map(task => (
            <TaskChip
              key={task.id}
              id={task.id}
              task={task}
              bot={task.botId ? botById.get(task.botId) : undefined}
              onClick={() => onSelectTask(task)}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[11.5px] font-medium text-muted-foreground">受限原因</span>
        <p className="text-[13px] leading-relaxed text-foreground text-pretty [overflow-wrap:anywhere]">{reason}</p>
      </div>

      <div className="flex flex-col gap-0.5 rounded-[10px] bg-muted px-2.5 py-2 tabular-nums">
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
          <Clock className="size-3.5 shrink-0 text-warning" aria-hidden />
          <span>{recovery.timeText}</span>
        </span>
        <span className="text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">{recovery.basisText}</span>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        {showAutoHint ? (
          <span className="text-[11.5px] text-muted-foreground">额度恢复后提示自动消失</span>
        ) : (
          <span />
        )}
        <PopoverOverrideButton
          spaceId={spaceId}
          name={engine.name}
          instanceId={engine.instanceId}
          localPause={engine.localPause}
        />
      </div>
    </div>
  )
}

/**
 * Compact board-level engine limit notice placed at the right side of the board filter bar (T-340).
 * Shows a single line of small amber text (not a full-width banner); expands a single-layer popover
 * with blocked TaskChips, a one-sentence plain-Chinese reason, Beijing time recovery, and override.
 * Disappears automatically once quota recovers or no tasks are blocked.
 */
export function BoardEngineLimitNotice({
  impacts,
  bots,
  className,
}: {
  impacts: LimitedEngineImpact[]
  bots: Bot[]
  className?: string
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now)

  const nextTick = useMemo(() => {
    let earliest = 0
    for (const { engine } of impacts) {
      for (const ts of [engine.until ?? 0, engine.probeAt ?? 0]) {
        if (ts > now && (earliest === 0 || ts < earliest)) earliest = ts
      }
    }
    return earliest
  }, [impacts, now])

  useEffect(() => {
    if (nextTick <= now) return
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, nextTick - Date.now())))
    return () => window.clearTimeout(timeout)
  }, [nextTick, now])

  if (!impacts.length) return null

  const triggerText = formatLimitTriggerText(impacts)
  const single = impacts.length === 1
  const first = impacts[0]
  const totalTasks = uniqueBlockedTaskCount(impacts)
  const heading = single
    ? `${first.spaceName ? `${first.spaceName} · ` : ''}${first.engine.name} ${engineLimitStatusLabel(first.engine)}`
    : `${impacts.length} 个引擎受限（${totalTasks} 个任务无法派工）`

  const handleSelectTask = (task: Task) => {
    setOpen(false)
    void navigate({ to: '/p/$pid/task/$tid', params: { pid: task.projectId, tid: task.id } })
  }

  return (
    <div data-testid="board-limit-notice" className={cn('flex max-w-full min-w-0 items-center', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          data-testid="board-limit-trigger"
          data-board-limit-trigger=""
          title={triggerText}
          className={cn(
            'relative inline-flex min-h-8 max-w-full min-w-0 items-center gap-1 rounded-lg px-1.5 py-1 text-xs leading-[1.3] font-medium text-warning tabular-nums outline-none transition-colors select-none',
            'hover:bg-[color-mix(in_oklab,var(--pill-warning-bg)_70%,transparent)]',
            'focus-visible:ring-3 focus-visible:ring-ring/50',
            'max-lg:min-h-7 max-lg:px-1 max-lg:after:absolute max-lg:after:-inset-x-1 max-lg:after:-inset-y-2',
            open && 'bg-[color-mix(in_oklab,var(--pill-warning-bg)_88%,transparent)]',
          )}
        >
          <span className="truncate">{triggerText}</span>
          <ChevronDown
            className={cn('size-3.5 shrink-0 opacity-85 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')}
            aria-hidden
          />
        </PopoverTrigger>
        <PopoverContent
          data-testid="board-limit-popover"
          aria-label="引擎受限详情"
          align="end"
          side="bottom"
          sideOffset={6}
          collisionPadding={12}
          className="w-[min(23rem,calc(100vw-1.5rem))] p-4 text-start"
        >
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-foreground [overflow-wrap:anywhere]">
                <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
                <span>{heading}</span>
              </div>
              <PopoverClose
                aria-label="收起受限详情"
                className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors select-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [@media(pointer:coarse)]:size-9 [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-1"
              >
                <X className="size-4" aria-hidden />
              </PopoverClose>
            </div>

            <div className="flex flex-col gap-4">
              {impacts.map((impact, idx) => (
                <div
                  key={`${impact.spaceId}:${impact.engine.instanceId ?? impact.engine.name}`}
                  className={cn(idx > 0 && 'border-t pt-4')}
                >
                  <ImpactSection
                    impact={impact}
                    bots={bots}
                    now={now}
                    showEngineHeader={!single}
                    showAutoHint={single}
                    onSelectTask={handleSelectTask}
                  />
                </div>
              ))}
            </div>

            {!single && (
              <p className="text-[11.5px] text-muted-foreground">额度恢复后提示自动消失</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

export function TaskResetButton({ target }: { target: NonNullable<Task['quotaTarget']> }) {
  const spaces = useSpaces()
  const engine = spaces.data?.find(space => space.id === target.spaceId)?.engines.find(e => e.name === target.name)
  if (engine && engine.state !== 'limited') return null
  return <ResetButton {...target} localPause={engine?.localPause ?? target.localPause} />
}

export function QuotaActions({ task }: { task: Pick<Task, 'quotaTarget'> }) {
  const target = task.quotaTarget
  if (!target) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <TaskResetButton target={target} />
      {isApiEngineName(target.name) && <Button variant="ghost" size="touch" render={<Link to="/settings" search={{ section: 'engines' }} />}>
        <Settings aria-hidden />去设置
      </Button>}
    </div>
  )
}
