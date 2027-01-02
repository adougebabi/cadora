import { PageTopBar } from '@/components/layout/page-top-bar'
import { MobileTrailHeader } from '@/components/layout/mobile-trail'
import { RunRecordSheet } from './run-record'
import { useIsFrameDesktop } from '@/lib/use-desktop'
import { MemberAvatar } from '@/components/bot/avatar'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Ban, Bot, CornerDownRight, Ellipsis, GitBranch, Pause, Play, RotateCcw, RotateCw, ScrollText, SkipForward, UserRoundCog , MessageCircle } from 'lucide-react'
import { Action, Control, Field, FormOverlay, Inset, ModalDialog } from '@/components/patterns'
import { Combobox } from '@/components/ui/combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { TaskStateBadge, TimeAgo } from '@/components/common'
import { useBots, useEngines, useReassignTask, useRunLog, useTaskAction } from '@/lib/queries'
import type { Bot as Agent, Run, Task } from '@/lib/types'
import { ParentStatus, TaskLevels } from './index'
import { TraceOverlay } from './trace'
import { isRunningTask, type parentSummary } from '@/lib/queue'
import { hasValue } from '@/lib/task-detail'
import { displayState } from '@/lib/queue'
import { instanceStatus, unavailable } from '@/lib/types'
import './more-actions.css'

export function TaskToolbar({ task, pid, latest, reassignOpen, onReassignOpenChange }: { projectName?: string; task: Task; pid: string; latest?: Run; reassignOpen?: boolean; onReassignOpenChange?: (open: boolean) => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const act = useTaskAction()
  const [dialog, setDialog] = useState<'assign' | 'trace' | 'cancel' | null>(null)
  // Cadora Iris 任务运行记录 (B 20): the phone menu opens the run steps; the Trace is one tap further.
  const [recordOpen, setRecordOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [sheet, setSheet] = useState(false)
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
  const desktop = useIsFrameDesktop()
  // What the task needs now sits at the foot of the work record (TaskBody); everything else lives in this
  // menu, with the destructive item last and set apart (A-01, design Cadora Iris D 01).
  // Cadora Iris B 08 更多操作: on phones the same actions open as a sheet of rows, destructive last in red.
  const pick = (run: () => void) => () => { setSheet(false); run() }
  const rows: { key: string; icon: React.ReactNode; label: string; run: () => void; danger?: boolean; hide?: boolean }[] = [
    { key: 'trace', icon: <ScrollText />, label: '运行记录', run: () => setRecordOpen(true) },
    { key: 'branch', icon: <GitBranch />, label: '复制分支名', hide: !task.branch, run: () => { void navigator.clipboard?.writeText(task.branch ?? '').then(() => toast.success('已复制分支名')) } },
    { key: 'reopen', icon: <RotateCcw />, label: '重新打开', hide: !reopenable, run: () => action('reopen') },
    { key: 'assign', icon: <UserRoundCog />, label: '重新指派', hide: !assignable, run: () => setDialog('assign') },
    { key: 'pause', icon: paused ? <Play /> : <Pause />, label: paused ? '恢复运行' : '暂停运行', hide: !(running || paused), run: () => action(paused ? 'resume' : 'pause') },
    { key: 'retry', icon: <RotateCw />, label: t('task.actions.retry'), hide: done || paused, run: () => action('retry') },
    { key: 'skip', icon: <SkipForward />, label: t('task.actions.skip'), hide: done || !task.canSkip, run: () => action('skip') },
    { key: 'cancel', icon: <Ban />, label: '取消任务', danger: true, hide: done || task.state === 'canceled', run: () => setDialog('cancel') },
  ]
  const phoneMenu = (
    <>
      <Action variant="ghost" iconOnly aria-label="更多操作" onClick={() => setSheet(true)}><Ellipsis /></Action>
      <FormOverlay mode="sheet" open={sheet} onOpenChange={setSheet} title="更多操作" description={`${task.id} · ${task.title}`}>
        <div data-more-sheet className="grid">
          {rows.filter(r => !r.hide).map(r => (
            <button key={r.key} type="button" disabled={act.isPending && r.key !== 'trace'} data-danger={r.danger || undefined} onClick={pick(r.run)} className="iris-sheet-row">
              <span className="iris-sheet-row-icon" aria-hidden>{r.icon}</span>
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
            </button>
          ))}
        </div>
      </FormOverlay>
    </>
  )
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
      {!desktop ? <MobileTrailHeader pid={pid} back="previous" title={task.id} actions={phoneMenu} /> : <PageTopBar
        desktop={desktop}
        title="任务详情"
        mobileTitle="任务详情"
        heading={
          <nav aria-label="任务导航" className="flex min-w-0 items-center gap-(--ui-space-6) text-(length:--ui-text-detail) font-normal">
            <Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} className="text-(--iris-muted) hover:underline">任务看板</Link>
            <span className="text-(--iris-muted)">/</span>
            <Link to="/p/$pid/task/$tid" params={{ pid, tid: task.id }} aria-current="page" className="font-bold text-(--ui-ink-1) hover:underline">{task.id}</Link>
          </nav>
        }
        mobileSubtitle={undefined}
        back={{ label: '返回任务看板', onClick: () => navigate({ to: '/p/$pid/group', params: { pid }, search: { tab: 'board' } }) }}
        action={desktop ? <>
          <Link to="/p/$pid/group" params={{ pid }} search={{ thread: task.id }} className="inline-flex h-(--ui-space-32) items-center gap-(--ui-space-6) rounded-(--ui-radius-control) px-(--ui-space-10) text-(length:--ui-text-3) text-(--ui-ink-2) hover:bg-(--ui-surface-3)">
            <MessageCircle aria-hidden className="size-(--ui-icon-sm)" />群聊记录
          </Link>
          {menu}
        </> : menu}
        mobileAction={phoneMenu}
      />}
      <RunRecordSheet task={task} open={recordOpen} onOpenChange={setRecordOpen} />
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
      <ModalDialog
        role="alertdialog"
        size="sm"
        showCloseButton={false}
        open={dialog === 'cancel'}
        onOpenChange={open => !open && setDialog(null)}
        title="取消任务"
        description={`取消 ${task.id} 后将停止后续运行，保留当前记录。`}
        footer={
          <>
            <Action variant="secondary" size="responsive" disabled={act.isPending} onClick={() => setDialog(null)}>保留任务</Action>
            <Action variant="destructive" size="responsive" busy={act.isPending} type="submit" form={`cancel-${task.id}`}>确认取消</Action>
          </>
        }
      >
        <form id={`cancel-${task.id}`} className="grid gap-3" onSubmit={e => { e.preventDefault(); action('cancel') }}>
          <Field id="cancel-task-reason" label="原因（选填）">
            <Control kind="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="例如，需求已发生变化" />
          </Field>
        </form>
      </ModalDialog>
      <AssignOverlay task={task} pid={pid} open={Boolean(reassignOpen) || dialog === 'assign'} onOpenChange={open => { onReassignOpenChange?.(open); setDialog(open ? 'assign' : null) }} />
    </>
  )
}

/** Who does the task (B 03 重新指派): pick a member or the pool, optionally an API engine, then confirm. */
function AssignOverlay({ task, pid, open, onOpenChange }: { task: Task; pid: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const bots = useBots(pid)
  const engines = useEngines()
  const reassign = useReassignTask(pid)
  const role = task.kind === 'design' ? 'design' : 'dev'
  const team = (bots.data ?? []).filter((b) => b.role === role && b.enabled && !b.deleted)
  const current = team.find((b) => b.id === task.botId)
  const initial = task.botPinned === false ? 'auto' : task.botId ?? 'auto'
  const [pick, setPick] = useState(initial)
  const [instance, setInstance] = useState(task.instanceId ?? '')
  const apis = (engines.data ?? []).filter(e => e.instance)
  const formId = `assign-${task.id}`
  const rows = [
    ...[...team].sort((a, b) => (a.id === task.botId ? -1 : b.id === task.botId ? 1 : 0)).map(b => ({
      value: b.id,
      icon: <MemberAvatar bot={b} size={32} />,
      title: b.name,
      detail: b.id === task.botId ? `当前负责人${b.status === 'working' ? ' · 工作中' : ' · 暂停派工'}` : `${t(`role.${b.role}`)} · ${b.engine} · ${b.status === 'working' ? '工作中' : '可接单'}`,
    })),
    { value: 'auto', icon: <span className="grid size-(--ui-space-32) place-items-center rounded-full bg-primary/10 text-primary-ink"><UserRoundCog className="size-(--ui-icon-sm)" aria-hidden /></span>, title: '自动分配', detail: current && task.botPinned === false ? t('task.assigneeAutoNow', { name: current.name }) : `从可用的${t(`role.${role}`)}成员中选择` },
  ]
  const submit = () => {
    const changed = pick !== initial || instance !== (task.instanceId ?? '')
    if (!changed) { onOpenChange(false); return }
    reassign.mutate({ taskId: task.id, botId: pick, ...(instance ? { instanceId: instance } : {}) }, {
      onSuccess: () => {
        onOpenChange(false)
        toast.success(instance && instance !== task.instanceId ? '已更换 API 引擎' : pick === 'auto' ? t('task.toPool') : t('task.reassigned', { name: team.find((b) => b.id === pick)?.name ?? pick }))
      },
      onError: (err) => toast.error(err.message),
    })
  }
  return (
    <FormOverlay open={open} onOpenChange={next => { if (next) { setPick(initial); setInstance(task.instanceId ?? '') } onOpenChange(next) }}
      title="重新指派" description={<span data-assign-context>{task.id} · {task.title}</span>}
      footer={<>
        <Action variant="secondary" size="responsive" disabled={reassign.isPending} onClick={() => onOpenChange(false)}>取消</Action>
        <Action variant="primary" size="responsive" busy={reassign.isPending} type="submit" form={formId}>确认指派</Action>
      </>}>
      <form id={formId} className="grid gap-(--ui-space-16)" onSubmit={e => { e.preventDefault(); submit() }}>
        <div role="radiogroup" aria-label={t('task.assignee')} data-assign-list className="grid">
          {rows.map(row => (
            <button key={row.value} type="button" role="radio" aria-checked={pick === row.value} onClick={() => setPick(row.value)}
              className="flex min-h-(--ui-row-h-lg) min-w-0 items-center gap-(--ui-space-12) border-b border-(--ui-border-card) py-(--ui-space-8) text-start last:border-b-0">
              {row.icon}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-(length:--ui-text-2) text-(--ui-ink-1)">{row.title}</span>
                <span className="block truncate text-(length:--ui-text-3) text-(--iris-muted)">{row.detail}</span>
              </span>
              {pick === row.value && <span className="shrink-0 text-(length:--ui-text-3) text-primary-ink">已选</span>}
            </button>
          ))}
        </div>
        {apis.length > 0 && (
          <Field id={`assign-instance-${task.id}`} label="引擎实例">
            <Combobox id={`assign-instance-${task.id}`} value={instance || 'default'} onChange={v => setInstance(v === 'default' ? '' : v)}
              options={[{ value: 'default', label: '跟随成员默认值' }, ...apis.map(e => ({ value: e.key, label: unavailable(e) ? `${e.label} · ${instanceStatus(e)}` : e.label }))]} />
          </Field>
        )}
      </form>
    </FormOverlay>
  )
}

/** What the page is about right now (Cadora Work Views): shown beside the state pill. */
export function taskContext(task: Task) {
  if (task.state === 'awaiting_approval') return task.kind === 'plan' ? '方案评审' : '原型评审'
  if (task.state === 'awaiting_merge') return '验收报告'
  if (task.state === 'verifying') return '验收进度'
  if (task.state === 'done') return task.kind === 'parent' ? '完成报告' : '完成记录'
  if (task.state === 'canceled') return '已取消'
  if (['ready', 'triage'].includes(task.state)) return '排队中'
  return '执行进度'
}

export function TaskHeading({ task, parent, summary, bot, botName, attempt, layout }: {
  layout?: 'flat'
  task: Task
  parent?: Task
  summary: ReturnType<typeof parentSummary>
  bot?: Agent
  botName?: string
  attempt: number
}) {
  if (layout === 'flat') return (
    <div className="min-w-0" data-task-heading="flat">
      {task.parentId && (
        <Link to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.parentId }} data-parent-link
          className="mb-(--ui-space-8) inline-flex max-w-full items-center gap-1 text-(length:--ui-text-detail) text-primary-ink hover:text-foreground">
          <CornerDownRight className="size-3.5 shrink-0" />
          <span className="truncate">父任务 · {task.parentId} {parent?.title}</span>
        </Link>
      )}
      <div className="flex min-w-0 items-center gap-(--ui-space-8)">
        {summary ? <ParentStatus summary={summary} /> : <span data-task-state className="iris-state-pill" data-tone={['awaiting_merge', 'awaiting_approval', 'parked', 'paused'].includes(task.state) ? 'warning' : task.state === 'done' ? 'success' : task.state === 'verifying' ? 'info' : 'neutral'}><TaskStateBadge state={displayState(task)} /></span>}
        <span data-task-context className="text-(length:--ui-text-detail) text-(--ui-ink-2)">{taskContext(task)}</span>
        <span data-task-id className="sr-only">{task.id}</span>
      </div>
      <h1 className="mt-(--ui-space-12) text-(length:--ui-text-display) leading-[39px] font-bold text-(--ui-ink-1) [overflow-wrap:anywhere]" title={task.title}>{task.title}</h1>
      {hasValue(task.summary) && <p data-task-summary className="mt-(--ui-space-8) text-(length:--ui-text-1) leading-6 text-(--ui-ink-2) [overflow-wrap:anywhere]">{task.summary}</p>}
    </div>
  )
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
