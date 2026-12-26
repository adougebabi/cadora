import { PageTopBar } from '@/components/layout/page-top-bar'
import { useIsDesktop } from '@/lib/use-desktop'
import { InstanceOptions } from '@/components/api-engines'
import { MemberAvatar } from '@/components/bot/avatar'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Ban, Bot, CornerDownRight, Ellipsis, Pause, Play, RotateCcw, RotateCw, ScrollText, SkipForward, UserRoundCog } from 'lucide-react'
import { Action, Control, Field, FormOverlay, Inset } from '@/components/patterns'
import { Combobox } from '@/components/ui/combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { TaskStateBadge, TimeAgo } from '@/components/common'
import { useBots, useReassignTask, useRunLog, useTaskAction } from '@/lib/queries'
import type { Bot as Agent, Run, Task } from '@/lib/types'
import { ParentStatus, TaskLevels } from './index'
import { TraceOverlay } from './trace'
import { isRunningTask, type parentSummary } from '@/lib/queue'
import { hasValue } from '@/lib/task-detail'
import { displayState } from '@/lib/queue'

export function TaskToolbar({ projectName, task, pid, latest }: { projectName: string; task: Task; pid: string; latest?: Run }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const act = useTaskAction()
  const [dialog, setDialog] = useState<'assign' | 'trace' | 'cancel' | null>(null)
  const [reason, setReason] = useState('')
  const trace = task.execution?.trace
  const log = useRunLog(dialog === 'trace' && !trace && latest ? latest.id : null, latest?.state === 'running' || latest?.state === 'queued')
  const paused = task.state === 'paused'
  const done = task.state === 'done'
  // A container finishes by itself when its sub-tasks do: there is nothing of its own to reopen.
  const reopenable = done && task.kind !== 'parent'
  const running = isRunningTask(task)
    && (!latest || latest.state === 'running') && task.kind !== 'parent'
  const assignable = ['dev', 'design'].includes(task.kind) && !['done', 'canceled'].includes(task.state)
  const action = (name: 'retry' | 'skip' | 'cancel' | 'pause' | 'resume' | 'reopen') =>
    act.mutate({ taskId: task.id, action: name, reason: name === 'cancel' ? reason.trim() : undefined }, {
      onSuccess: () => {
        if (name === 'cancel') setDialog(null)
        if (name !== 'skip') toast(t('toast.done'))
      },
      onError: (e) => { if (name !== 'skip') toast.error(e.message) },
    })
  const desktop = useIsDesktop('(min-width: 769px)')
  // What the task needs now sits at the foot of the work record (TaskBody); everything else lives in this
  // menu, with the destructive item last and set apart (A-01, design Cadora Iris D 01).
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Action variant="ghost" iconOnly aria-label="更多操作" />}><Ellipsis /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44 rounded-xl p-1.5 [&_[data-slot=dropdown-menu-item]]:min-h-11 [&_[data-slot=dropdown-menu-item]]:gap-2.5 [&_[data-slot=dropdown-menu-item]]:px-2.5">
        {reopenable && <DropdownMenuItem disabled={act.isPending} onClick={() => action('reopen')}><RotateCcw />重新打开</DropdownMenuItem>}
        {assignable && <DropdownMenuItem onClick={() => setDialog('assign')}><UserRoundCog />重新指派</DropdownMenuItem>}
        {(running || paused) && <DropdownMenuItem disabled={act.isPending} onClick={() => action(paused ? 'resume' : 'pause')}>
          {paused ? <><Play />恢复运行</> : <><Pause />暂停运行</>}
        </DropdownMenuItem>}
        {!done && !paused && <DropdownMenuItem disabled={act.isPending} onClick={() => action('retry')}><RotateCw />{t('task.actions.retry')}</DropdownMenuItem>}
        {!done && task.canSkip && <DropdownMenuItem disabled={act.isPending} onClick={() => action('skip')}><SkipForward />{t('task.actions.skip')}</DropdownMenuItem>}
        <DropdownMenuItem onClick={() => setDialog('trace')}><ScrollText />查看 Trace 日志</DropdownMenuItem>
        {!done && task.state !== 'canceled' && <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setDialog('cancel')}><Ban />取消任务</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <>
      <PageTopBar
        desktop={desktop}
        title="任务详情"
        mobileTitle="任务详情"
        subtitle={
          <nav aria-label="任务导航" className="flex items-center gap-2">
            <Link to="/p/$pid/group" params={{ pid }} search={{}} className="hover:underline">{projectName.split(' · ')[0]}</Link>
            <span>/</span>
            <Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} className="hover:underline">任务看板</Link>
            <span>/</span>
            <Link to="/p/$pid/task/$tid" params={{ pid, tid: task.id }} aria-current="page" className="hover:underline">{task.id}</Link>
          </nav>
        }
        mobileSubtitle={undefined}
        back={{ label: '返回任务看板', onClick: () => navigate({ to: '/p/$pid/group', params: { pid }, search: { tab: 'board' } }) }}
        action={menu}
        mobileAction={menu}
      />
      <TraceOverlay
        title={`${task.id} · Trace 日志`}
        trigger={<span hidden />}
        open={dialog === 'trace'}
        onOpenChange={open => setDialog(open ? 'trace' : null)}
      >
        <Inset className="max-h-[60dvh] overflow-auto overscroll-contain" render={<pre className="text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" />}>
          {trace || (log.isError ? '日志加载失败，请重新打开重试' : latest && log.isPending ? '正在加载日志…' : log.data?.lines?.join('\n') || t('run.noLog'))}
        </Inset>
      </TraceOverlay>
      <FormOverlay
        open={dialog === 'cancel'}
        onOpenChange={open => !open && setDialog(null)}
        title={`取消任务 ${task.id}`}
        footer={
          <>
            <Action variant="secondary" size="responsive" disabled={act.isPending} onClick={() => setDialog(null)}>保留任务</Action>
            <Action variant="destructive" size="responsive" busy={act.isPending} type="submit" form={`cancel-${task.id}`}>确认取消</Action>
          </>
        }
      >
        <form id={`cancel-${task.id}`} className="grid gap-3" onSubmit={e => { e.preventDefault(); action('cancel') }}>
          <Field id="cancel-task-reason" label="取消原因（选填）">
            <Control kind="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="用户主动取消" />
          </Field>
        </form>
      </FormOverlay>
      <FormOverlay open={dialog === 'assign'} onOpenChange={open => !open && setDialog(null)} title={`${task.id} · 重新指派`} description="选择接手此任务的成员，切换后立即生效">
        <Assignee task={task} pid={pid} onAssigned={() => setDialog(null)} />
      </FormOverlay>
    </>
  )
}

/** Who does the task: a bot kept on it, or the bot pool (any bot that takes its size and can run now). */
function Assignee({ task, pid, onAssigned }: { task: Task; pid: string; onAssigned: () => void }) {
  const { t } = useTranslation()
  const bots = useBots(pid)
  const reassign = useReassignTask(pid)
  const role = task.kind === 'design' ? 'design' : 'dev'
  const team = (bots.data ?? []).filter((b) => b.role === role && b.enabled && !b.deleted)
  const current = team.find((b) => b.id === task.botId)
  const value = task.botPinned === false ? 'auto' : task.botId ?? 'auto'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={`assignee-${task.id}`} className="text-(length:--ui-text-detail) text-muted-foreground">{t('task.assignee')}</label>
      <Combobox
        id={`assignee-${task.id}`}
        value={task.instanceId ? 'instance' : value}
        disabled={reassign.isPending}
        className="min-w-0 flex-1 sm:max-w-xs"
        options={[
          ...(task.instanceId ? [{ value: 'instance', label: `${current?.name ?? t('task.assigneeAuto')} · ${task.instanceName}` }] : []),
          { value: 'auto', label: task.botPinned === false && current ? t('task.assigneeAutoNow', { name: current.name }) : t('task.assigneeAuto') },
          ...team.map((b) => ({ value: b.id, label: `${b.name} · ${b.engine}` })),
        ]}
        onChange={(botId) => {
          if (botId === 'instance') return
          reassign.mutate(
            { taskId: task.id, botId },
            {
              onSuccess: () => {
                onAssigned()
                toast.success(botId === 'auto' ? t('task.toPool') : t('task.reassigned', { name: team.find((b) => b.id === botId)?.name ?? botId }))
              },
              onError: (err) => toast.error(err.message),
            },
          )
        }}
      />
      <InstanceOptions value={task.instanceId ?? ''} select={instanceId => {
        if (reassign.isPending) return
        reassign.mutate({ taskId: task.id, botId: value, instanceId }, {
          onSuccess: () => { onAssigned(); toast.success('已更换 API 引擎') },
          onError: err => toast.error(err.message),
        })
      }} />
    </div>
  )
}


export function TaskHeading({ task, parent, summary, bot, botName, attempt }: {
  task: Task
  parent?: Task
  summary: ReturnType<typeof parentSummary>
  bot?: Agent
  botName?: string
  attempt: number
}) {
  return (
    <div className="min-w-0">
      {task.parentId && (
        <Link to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.parentId }} data-parent-link
          className="inline-flex min-h-11 max-w-full items-center rounded-full text-(length:--ui-text-detail) text-primary-ink hover:text-foreground focus-visible:ring-2 pointer-fine:min-h-6">
          <span className="flex min-w-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-1">
            <CornerDownRight className="size-3.5 shrink-0" />
            <span className="truncate">父任务 · {task.parentId} {parent?.title}</span>
          </span>
        </Link>
      )}
      <div className="flex min-w-0 items-center gap-9">
        <span data-task-id className="shrink-0 text-(length:--ui-text-detail) text-(--ui-ink-2) tabular-nums">{task.id}</span>
        {summary ? <ParentStatus summary={summary} /> : <span data-task-state className="iris-state-pill" data-tone={['awaiting_merge', 'awaiting_approval', 'parked', 'paused'].includes(task.state) ? 'warning' : task.state === 'done' ? 'success' : 'neutral'}><TaskStateBadge state={displayState(task)} /></span>}
      </div>
      <h1 className="mt-3 truncate text-(length:--ui-text-display) leading-[39px] font-bold text-(--ui-ink-1)" title={task.title}>{task.title}</h1>
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-(length:--ui-text-2) text-(--ui-ink-2)">
        <span className="flex max-w-full min-w-0 items-center gap-2.5 whitespace-pre">
          {bot ? <MemberAvatar bot={bot} completed={task.state === 'done'} size={26} /> : <Bot className="size-4 shrink-0 text-primary-ink" aria-hidden />}
          <span className="truncate" title={botName}>{hasValue(botName) ? botName : '未指派'}</span>
          <TaskLevels task={task} plain />
        </span>
        <span className="ms-auto shrink-0 text-(length:--ui-text-detail) text-(--iris-muted) tabular-nums" title={attempt > 0 ? `第 ${attempt} 次运行` : undefined}>
          {!!task.updatedAt && <TimeAgo at={task.updatedAt} className="text-inherit" />}
        </span>
      </div>
    </div>
  )
}
