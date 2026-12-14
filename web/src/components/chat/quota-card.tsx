import { Fragment, useState } from 'react'
import { ChevronRight, CircleCheck, Zap } from 'lucide-react'
import { MemberAvatar } from '@/components/bot/avatar'
import { Pill, TimeAgo } from '@/components/common'
import { Button } from '@/components/ui/button'
import { useInbox, useResetQuota, useResolveInbox, useRuns, useSpaces } from '@/lib/queries'
import type { Bot, Task, TextMessage } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingTime } from '@/lib/wait-reason'
import { ChatCard } from './card'
import { TaskChip } from './thinking'

type Quota = NonNullable<TextMessage['quota']>

function QuotaLog({ taskId, runId, detail }: { taskId: string; runId: string; detail?: string }) {
  const runs = useRuns(taskId)
  return (
    <div className="mt-2 border-t pt-2 text-xs leading-5 text-muted-foreground">
      {detail && <p className="mb-2 whitespace-pre-wrap">{detail}</p>}
      {runs.isPending ? '正在读取日志…' : runs.isError ? '日志读取失败' : !runs.data.length ? '暂无运行记录' :
        runs.data.map(run => (
          <p key={run.id} className={run.id === runId ? 'font-medium text-foreground' : undefined}>
            {run.id} · {run.startedAt ? formatBeijingDateTime(run.startedAt) : '等待派工'} · {run.summary}
          </p>
        ))}
    </div>
  )
}

const actionClass = 'relative h-8! min-h-8! rounded-lg px-3 text-[13px] after:absolute after:inset-x-0 after:-inset-y-1.5'
const tagClass = 'rounded-full bg-muted px-2 py-0.5 text-[11px] leading-4'

export function QuotaCard({ quota, detail, at, bot, tasks, onTaskClick }: {
  quota: Quota
  detail?: string
  at: number
  bot?: Bot
  tasks: Map<string, Task>
  onTaskClick?: (id: string) => void
}) {
  const { target, released, runId, waitMinutes } = quota
  const space = useSpaces().data?.find(s => s.id === target.spaceId)
  const engine = space?.engines.find(e => target.instanceId ? e.instanceId === target.instanceId : e.name === target.name)
  const reminder = useInbox().data?.find(item => item.id === quota.reminderId)
  const waiting = quota.waiting || reminder?.waiting
  const accountWide = engine?.state === 'limited' && !engine.limitBot && !target.localPause
  const taskIds = [...new Set([...quota.taskIds, ...(reminder?.affectedTasks ?? [])
    .filter(task => task.state === 'parked' && tasks.has(task.id))
    .map(task => task.id)])]
  const reset = useResetQuota()
  const wait = useResolveInbox()
  const [open, setOpen] = useState(false)
  const busy = reset.isPending || wait.isPending
  const title = `${space?.name ?? target.spaceId} · ${target.name}`
  const until = quota.manualOnly ? undefined : engine?.until
  const amount = (value?: number) => value == null ? '未知' : value + (quota.unit ?? '')
  const member = (
    <span className="inline-flex max-w-full items-center gap-1 align-middle">
      {bot && <MemberAvatar bot={bot} size={18} quotaLimited={!released} />}
      <span>{bot?.name ?? engine?.limitBotName ?? quota.botId}</span>
    </span>
  )
  const chip = (id: string) => <TaskChip key={id} id={id} task={tasks.get(id)} bot={bot} onClick={onTaskClick} />
  const log = open && taskIds[0] && <QuotaLog taskId={taskIds[0]} runId={runId} detail={detail} />
  const toggle = { 'aria-expanded': open, onClick: () => setOpen(value => !value) }

  if (released) return (
    <ChatCard className="border-success/25 bg-success/5 p-3 text-[13px] [overflow-wrap:anywhere]">
      <div role="status" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
        <div className="flex items-start gap-1.5 font-semibold leading-5">
          <CircleCheck className="mt-0.5 size-4 shrink-0 fill-success text-background" aria-hidden />
          <span>
            {title} 额度限制已解除{' '}
            <span className="whitespace-nowrap font-normal text-muted-foreground">· <TimeAgo at={released.at} /></span>
          </span>
        </div>
        <Button {...toggle} variant="outline" size="sm" className={actionClass}>查看调度日志</Button>
        <div className="col-span-full flex items-start gap-1.5 leading-6 sm:pl-[22px]">
          <span aria-hidden className="text-muted-foreground">↳</span>
          <span className="min-w-0 [&_button[data-task-chip]]:rounded-full [&_button[data-task-chip]]:bg-warning/10">
            {released.manual ? '已手动解除额度限制' : '额度已自动恢复'}，
            {released.requeued.length > 0 && <>挂起任务 {released.requeued.map((id, index) => (
              <Fragment key={id}>{index > 0 && '、'}{chip(id)}</Fragment>
            ))} 已重新入队，</>}
            {member} 恢复派工
          </span>
        </div>
      </div>
      {log}
    </ChatCard>
  )

  return (
    <ChatCard busy={busy} className="max-w-[38rem] p-3 text-sm [overflow-wrap:anywhere] sm:px-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="size-2 rounded-full bg-warning" aria-hidden />
        <Pill tone="warning" icon={Zap} className="h-5 px-1.5 text-[11px]">额度受限</Pill>
        <strong className="text-sm font-semibold text-foreground">{title}</strong>
        <TimeAgo at={at} />
        <span className="ml-auto tabular-nums">{quota.manualOnly ? '需手动处理' : until ? `${formatBeijingDateTime(until)} 预计重试` : '预计重试时间未知'}</span>
      </div>
      <p className="mt-3 text-[15px] leading-6 font-semibold">{accountWide ? '该账号下所有 Bot 暂停派工' : <>仅暂停 {member}，同引擎其他 Bot 照常派工</>}</p>
      <div className="mt-1 text-[13px] leading-5 text-muted-foreground">
        {quota.manualOnly ? '等待人工处理' : until ? `预计 ${formatBeijingTime(until)} 后重试` : '等待额度恢复'}
        {!quota.manualOnly && !!engine?.probeAt && '（每分钟自动探测）'} · 原因：{quota.reason} · 详见{' '}
        <button type="button" {...toggle} className="inline-flex items-center text-primary hover:underline">
          {runId} 日志<ChevronRight className={open ? 'size-3 rotate-90' : 'size-3'} aria-hidden />
        </button>
      </div>
      {log}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {quota.window && <span className={tagClass}>{quota.window === 'five_hour' ? '5 小时' : quota.window === 'seven_day' ? '7 天' : quota.window}窗口</span>}
        {!!waitMinutes && <span className={tagClass}>本地规则等待 {waitMinutes % 60 ? waitMinutes + ' 分钟' : waitMinutes / 60 + 'h'}</span>}
        <span className={tagClass}>{!quota.manualOnly && !!engine?.probeAt && '探测中 · '}剩余{amount(quota.remaining)}{quota.limit != null && ` / 上限 ${amount(quota.limit)}`}</span>
      </div>
      <h4 className="mt-5 mb-1.5 text-[13px] font-semibold">受影响挂起任务 ({taskIds.length})</h4>
      <ul className="space-y-2">
        {taskIds.map(id => (
          <li key={id} className="flex min-h-9 items-center gap-1.5 rounded-lg border border-border/70 px-2 py-1 hover:bg-muted/40 [&_button[data-task-chip]]:rounded-full [&_button[data-task-chip]]:bg-warning/10 [&_button[data-task-chip]]:text-warning">
            {chip(id)}
            <button type="button" onClick={() => onTaskClick?.(id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px]">
              <span className="min-w-0 flex-1">{tasks.get(id)?.title ?? '任务详情'}</span>
              <span className={`${tagClass} shrink-0`}>已挂起</span>
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" className={actionClass} disabled={busy || waiting} onClick={() => wait.mutate(quota.reminderId)}>
          {waiting ? '等待恢复中' : '等它恢复'}
        </Button>
        <Button size="sm" className={actionClass} disabled={busy || engine?.state !== 'limited'} onClick={() => reset.mutate({ id: target.spaceId, engine: target.instanceId ?? target.name })}>
          {reset.isPending ? '解除中…' : '解除额度限制'}
        </Button>
      </div>
      {(reset.error || wait.error || (reset.isSuccess && engine?.state === 'limited')) &&
        <p role="alert" className="mt-2 text-xs text-destructive">{reset.error?.message ?? wait.error?.message ?? '重试后仍受限，任务继续挂起'}</p>}
    </ChatCard>
  )
}
