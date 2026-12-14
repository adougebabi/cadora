import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { useIsDesktop } from '@/lib/use-desktop'
import { InstanceOptions } from '@/components/api-engines'
import { MemberAvatar } from '@/components/bot/avatar'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ArrowLeft, Bot, CornerDownRight } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { DrawerClose } from '@/components/ui/drawer'
import { TaskStateBadge, TimeAgo } from '@/components/common'
import { useBots, useReassignTask, useRunLog, useTaskAction } from '@/lib/queries'
import type { Bot as Agent, Run, Task } from '@/lib/types'
import { ParentStatus, TaskLevels } from './index'
import { TaskDrawer } from './drawer'
import { TraceOverlay } from './trace'
import { TaskLabels } from './labels'
import { isRunningTask, type parentSummary } from '@/lib/queue'
import { hasValue } from '@/lib/task-detail'
import { displayState } from '@/lib/queue'

export function TaskToolbar({ projectName, task, pid, latest }: { projectName: string; task: Task; pid: string; latest?: Run }) {
  const { t } = useTranslation()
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
  const items: ('retry' | 'skip' | 'cancel' | 'pause' | 'resume')[] = []
  if (running) items.push('pause')
  if (paused) items.push('resume')
  if (!paused) items.push('retry')
  if (task.canSkip) items.push('skip')
  if (task.state !== 'canceled') items.push('cancel')
  const action = (name: typeof items[number] | 'reopen') =>
    act.mutate({ taskId: task.id, action: name, reason: name === 'cancel' ? reason.trim() : undefined }, {
      onSuccess: () => {
        if (name === 'cancel') setDialog(null)
        if (name !== 'skip') toast(t('toast.done'))
      },
      onError: (e) => { if (name !== 'skip') toast.error(e.message) },
    })
  const desktop = useIsDesktop('(min-width: 769px)')
  const actions = (
    <div role="group" aria-label="任务操作" className={desktop ? "flex flex-wrap items-center gap-1.5 [&>button]:h-8 [&>button]:px-[9px] [&>button]:text-xs" : "flex items-center gap-1.5 max-[769px]:fixed max-[769px]:inset-x-0 max-[769px]:bottom-0 max-[769px]:bg-card max-[769px]:px-3 max-[360px]:[&>button]:px-1 max-[769px]:pt-2 max-[769px]:pb-[calc(.75rem+env(safe-area-inset-bottom))] max-[769px]:border-t max-[769px]:border-border/50 max-[769px]:[&>button]:flex-1 [&>button]:h-11 [&>button]:px-2 [&>button]:text-[13px]"}>
      {reopenable && <Button variant="outline" disabled={act.isPending} onClick={() => action('reopen')}>重新打开</Button>}
      {assignable && <Button variant="outline" onClick={() => setDialog('assign')}>重新指派</Button>}
      {(running || paused) && <Button className="max-[769px]:hidden" variant="outline" disabled={act.isPending} onClick={() => action(paused ? 'resume' : 'pause')}>
        {paused ? '恢复运行' : '暂停运行'}
      </Button>}
      <TraceOverlay
        title={`${task.id} · Trace 日志`}
        trigger={<Button type="button" variant="outline">查看 Trace 日志</Button>}
        open={dialog === 'trace'}
        onOpenChange={open => setDialog(open ? 'trace' : null)}
      >
        <pre className="max-h-[60dvh] overflow-auto overscroll-contain rounded-lg bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {trace || (log.isError ? '日志加载失败，请重新打开重试' : latest && log.isPending ? '正在加载日志…' : log.data?.lines?.join('\n') || t('run.noLog'))}
        </pre>
      </TraceOverlay>
      {!done && task.state !== 'canceled' && <Button variant="outline" className="hidden min-[769px]:inline-flex" onClick={() => setDialog('cancel')}>取消任务</Button>}
      {!done && (
        <TaskDrawer trigger={<Button variant="outline" className="min-[769px]:hidden">更多</Button>} title="更多操作">
          <div className="flex flex-col gap-2 overflow-y-auto overscroll-contain">
            {items.map((a) => (
              <DrawerClose
                key={a}
                disabled={act.isPending}
                onClick={() => a === 'cancel' ? setDialog('cancel') : action(a)}
                render={<Button type="button" size="touch" variant={a === 'cancel' ? 'destructive' : 'ghost'} className="justify-start focus-visible:ring-inset" />}
              >
                {a === 'pause' ? '暂停运行' : a === 'resume' ? '恢复运行' : t(`task.actions.${a}`)}
              </DrawerClose>
            ))}
          </div>
        </TaskDrawer>
      )}
    </div>
  )
  return (
    <>
      {desktop ? (
        <DesktopPageHeader
          project={<Link to="/p/$pid/group" params={{ pid }} search={{}}>{projectName}</Link>}
          title="任务详情"
          subtitle={
            <nav aria-label="任务导航" className="flex items-center gap-1.5">
              <Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} className="hover:underline">任务看板</Link>
              <span>/</span>
              <Link to="/p/$pid/task/$tid" params={{ pid, tid: task.id }} aria-current="page" className="hover:underline">{task.id}</Link>
            </nav>
          }
          actions={actions}
        />
      ) : (
        <header className="sticky top-0 z-20 flex min-h-12 items-center justify-between gap-2 bg-card px-4">
          <nav aria-label="任务导航" className="flex items-center gap-3 text-[15px] font-medium">
            <Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} className="inline-flex min-h-11 items-center gap-2 rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2">
              <ArrowLeft className="size-5" />
              <span className="whitespace-nowrap text-foreground">{task.id} · 任务详情</span>
            </Link>
          </nav>
          {actions}
        </header>
      )}
      <Dialog open={dialog === 'cancel'} onOpenChange={open => !open && setDialog(null)}>
        <DialogContent className="min-w-0">
          <DialogTitle>取消任务 {task.id}</DialogTitle>
          <form className="grid gap-3" onSubmit={e => { e.preventDefault(); action('cancel') }}>
            <label className="grid gap-2 text-sm">
              取消原因（选填）
              <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="用户主动取消" />
            </label>
            <Button variant="destructive" disabled={act.isPending} type="submit">确认取消</Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === 'assign'} onOpenChange={open => !open && setDialog(null)}>
        <DialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto">
          <DialogTitle>{task.id} · 重新指派</DialogTitle>
          <Assignee task={task} pid={pid} onAssigned={() => setDialog(null)} />
        </DialogContent>
      </Dialog>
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
      <label htmlFor={`assignee-${task.id}`} className="text-[13px] text-muted-foreground">{t('task.assignee')}</label>
      <select
        id={`assignee-${task.id}`}
        value={task.instanceId ? 'instance' : value}
        disabled={reassign.isPending}
        onChange={(e) => {
          const botId = e.target.value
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
        className="h-11 min-w-0 flex-1 rounded-lg border bg-card px-3 text-[15px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:max-w-xs"
      >
        {task.instanceId && <option value="instance" disabled>{current?.name ?? t('task.assigneeAuto')} · {task.instanceName}</option>}
        <option value="auto">{task.botPinned === false && current ? t('task.assigneeAutoNow', { name: current.name }) : t('task.assigneeAuto')}</option>
        {team.map((b) => (
          <option key={b.id} value={b.id}>{b.name} · {b.engine}</option>
        ))}
      </select>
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
    <div className="min-w-0 space-y-2">
      {task.parentId && (
        <Link to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.parentId }} data-parent-link
          className="inline-flex min-h-11 max-w-full items-center rounded-full text-[13px] text-primary hover:text-foreground focus-visible:ring-2 pointer-fine:min-h-6">
          <span className="flex min-w-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-1">
            <CornerDownRight className="size-3.5 shrink-0" />
            <span className="truncate">父任务 · {task.parentId} {parent?.title}</span>
          </span>
        </Link>
      )}
      <h1 className="break-words text-xl leading-snug font-semibold @4xl:text-[22px]">{task.title}</h1>
      <div className="flex items-center gap-1 whitespace-nowrap @2xl:gap-2 [&_[data-pill]]:h-6 [&_[data-pill]]:px-1.5 @2xl:[&_[data-pill]]:px-2 [&_[data-tag]]:border [&_[data-tag][data-pill=neutral]]:bg-transparent [&>[aria-label]]:flex-nowrap">
        {summary ? <ParentStatus summary={summary} /> : <TaskStateBadge state={displayState(task)} />}
        <TaskLevels task={task} />
        <span className="inline-flex h-6 min-w-0 items-center gap-1 rounded-full border px-1.5 text-xs @2xl:px-2">
          {bot ? <MemberAvatar bot={bot} completed={task.state === 'done'} size={16} /> : <Bot className="size-3.5 shrink-0 text-primary" />}<span className="truncate" title={botName}>{hasValue(botName) ? botName : '未指派'}</span>
        </span>
      </div>
      <TaskLabels taskId={task.id} projectId={task.projectId} labels={task.labels ?? []} />
      <div className="flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground tabular-nums @2xl:text-[13px]">
        {!!task.updatedAt && <span><TimeAgo at={task.updatedAt} className="text-inherit" />更新</span>}
        {attempt > 0 && <span>{task.updatedAt ? '· ' : ''}第 {attempt} 次运行</span>}
        {hasValue(task.branch) && <span className="truncate" title={task.branch}>{task.updatedAt || attempt ? '· ' : ''}分支：{task.branch}</span>}
      </div>
    </div>
  )
}
