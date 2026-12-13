import { NavigationMenu } from '@/components/layout/menu'
import { InlineMarkdown } from '@/components/chat/markdown'
import { EngineLimit, QuotaActions } from '@/components/engine-limit'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ArrowLeft, Bot, Check, ChevronDown, ChevronRight, CircleAlert, Clock, CornerLeftUp, ExternalLink, Loader2, MoreHorizontal, NotebookPen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { TaskDrawer } from '@/components/task/drawer'
import { TraceOverlay } from '@/components/task/trace'
import { DrawerClose } from '@/components/ui/drawer'
import { useIsDesktop } from '@/lib/use-desktop'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, Pill, QueryView, Section, StatusDot, TaskStateBadge, TimeAgo } from '@/components/common'
import { ParentStatus, SubtaskProgressLine, TaskLevels, botLabel } from '@/components/task'
import { Acceptance, DetailCard, TaskAside, type DetailTask } from '@/components/task/detail'
import { Tokens } from '@/components/quota'
import { formatCost } from '@/lib/utils'
import { CodeDesignCard, isCodeDesign } from '@/components/design/card'
import { TaskPrototype } from '@/components/task/prototype'
import { TaskLabels } from '@/components/task/labels'
import { ScreenshotThumb } from '@/components/task/screens'
import { apiReady } from '@/lib/types'
import { useEngines, useBots, useProject, useCancelRun, usePrototypeInfo, useRunLog, useRuns, useSpaces, useTask, useReassignTask, useTaskAction, useTasks, useVerification } from '@/lib/queries'
import { parentSummary, queueLabel, queueReason, isBlockedSubtask, blockedReason, subtasksByParent } from '@/lib/queue'
import { getTaskPushInfo } from '@/lib/push-status'
import { api, isMock } from '@/lib/backend'
import type { Bot as TaskBot, CheckResult, Run, RunUsage, StepSkip, Task } from '@/lib/types'
import { checkTone, type Tone } from '@/lib/status'

const runTone: Record<Run['state'], Tone> = { queued: 'neutral', running: 'info', succeeded: 'success', failed: 'destructive', lost: 'warning', suspended: 'warning', canceled: 'neutral' }

export default function TaskPage() {
  const { t } = useTranslation()
  const { pid, tid } = useParams({ from: '/p/$pid/task/$tid' })
  const task = useTask(tid)
  return (
    <div className="@container min-h-svh bg-muted/40 pb-20 text-sm [overflow-wrap:anywhere]">
      <QueryView
        query={task}
        loading={
          <div className="space-y-3 p-4">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        }
        empty={<EmptyState title={t('task.notFound')} />}
      >
        {(data) => <TaskBody key={tid} task={data!} pid={pid} />}
      </QueryView>
    </div>
  )
}

function TaskToolbar({ task, pid, latest }: { task: Task; pid: string; latest?: Run }) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const [dialog, setDialog] = useState<'assign' | 'trace' | null>(null)
  const desktop = useIsDesktop()
  const more = <Button type="button" variant="outline" size="icon-touch" aria-label="更多操作"><MoreHorizontal /></Button>
  const trace = task.execution?.trace
  const log = useRunLog(dialog === 'trace' && !trace && latest ? latest.id : null, latest?.state === 'running' || latest?.state === 'queued')
  const paused = task.state === 'paused'
  const pausable = ['ready', 'designing', 'developing', 'verifying', 'parked', 'awaiting_approval', 'awaiting_merge'].includes(task.state)
  const assignable = ['dev', 'design'].includes(task.kind) && !['done', 'canceled'].includes(task.state)
  const items: ('retry' | 'skip' | 'cancel')[] = []
  if (!paused) items.push('retry')
  if (task.canSkip) items.push('skip')
  items.push('cancel')
  const action = (name: typeof items[number] | 'pause' | 'resume') =>
    act.mutate({ taskId: task.id, action: name }, {
      onSuccess: () => { if (name !== 'skip') toast(t('toast.done')) },
      onError: (e) => { if (name !== 'skip') toast.error(e.message) },
    })
  return (
    <header className="max-[769px]:sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-3 max-lg:gap-y-2 border-b bg-card px-3 pb-2 @2xl:py-2 @2xl:px-5 @5xl:px-6">
      <div className="flex items-center gap-3 text-[15px]">
        <NavigationMenu />
        <Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} className="inline-flex min-h-11 items-center gap-2 rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2">
          <ArrowLeft className="size-4" />任务列表
        </Link>
        <span className="text-muted-foreground">/</span><strong>{task.id}</strong>
      </div>
      <div className="flex w-full items-center justify-between gap-1.5 @2xl:w-auto [&_button]:h-11 [&_button]:px-2 [&_button]:text-[13px] @2xl:[&_button]:px-3 @2xl:[&_button]:text-sm [@media(pointer:fine)]:@2xl:[&_button]:h-8">
        <Button variant="outline" disabled={!assignable} onClick={() => setDialog('assign')}>重新指派</Button>
        <Button variant="outline" disabled={act.isPending || (!paused && !pausable)} onClick={() => action(paused ? 'resume' : 'pause')}>
          {paused ? '恢复运行' : '暂停运行'}
        </Button>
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
        {desktop ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={more} />
            <DropdownMenuContent align="end">
              {items.map((a) => (
                <DropdownMenuItem key={a} className="min-h-11" variant={a === 'cancel' ? 'destructive' : 'default'} disabled={act.isPending} onClick={() => action(a)}>
                  {t(`task.actions.${a}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <TaskDrawer trigger={more} title="更多操作">
            <div className="flex flex-col gap-2 overflow-y-auto overscroll-contain">
              {items.map((a) => (
                <DrawerClose
                  key={a}
                  disabled={act.isPending}
                  onClick={() => action(a)}
                  render={<Button type="button" size="touch" variant={a === 'cancel' ? 'destructive' : 'ghost'} className="justify-start focus-visible:ring-inset" />}
                >
                  {t(`task.actions.${a}`)}
                </DrawerClose>
              ))}
            </div>
          </TaskDrawer>
        )}
      </div>
      <Dialog open={dialog === 'assign'} onOpenChange={open => !open && setDialog(null)}>
        <DialogContent className="min-w-0">
          <DialogTitle>{task.id} · 重新指派</DialogTitle>
          <Assignee task={task} pid={pid} onAssigned={() => setDialog(null)} />
        </DialogContent>
      </Dialog>
    </header>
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
        value={value}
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
        <option value="auto">{task.botPinned === false && current ? t('task.assigneeAutoNow', { name: current.name }) : t('task.assigneeAuto')}</option>
        {team.map((b) => (
          <option key={b.id} value={b.id}>{b.name} · {b.engine}</option>
        ))}
      </select>
    </div>
  )
}

function ApiRecovery({ task }: { task: Task }) {
  const engines = useEngines()
  const spaces = useSpaces()
  const retry = useTaskAction()
  const space = spaces.data?.find(s => s.id === task.quotaTarget?.spaceId)
  const limit = space?.engines.find(e => e.name === task.quotaTarget?.name)
  const ready = apiReady(engines.data?.find(e => e.key === 'api')?.api)
  return (
    <div className="space-y-2 text-[13px]">
      {space && limit && (limit.state === 'limited' || !!limit.resets?.length) && <dl><EngineLimit spaceId={space.id} spaceName={space.name} engine={limit} /></dl>}
      {limit?.state !== 'limited' && <p className="flex items-start gap-2 rounded-lg bg-muted p-3">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        {task.quotaTarget ? '本地拦截已解除。请确认服务商额度已恢复，再手动重试。'
          : task.engineFailure === 'configuration' && ready ? '配置已补全，可手动重试。' : task.parkedReason}
      </p>}
      {engines.isSuccess && !ready && task.engineFailure !== 'configuration' && <p className="text-muted-foreground">当前配置不完整，请先补全 API Key 和模型。</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="touch" variant="outline" render={<Link to="/settings" search={{ section: 'engines' }} />}>去设置</Button>
        {ready && (!task.quotaTarget || limit?.state === 'ok') && <Button size="touch" disabled={retry.isPending}
          onClick={() => retry.mutate({ taskId: task.id, action: 'retry' }, { onError: err => toast.error(err.message) })}>重试</Button>}
      </div>
    </div>
  )
}

function TaskBody({ task, pid }: { task: DetailTask; pid: string }) {
  const { t } = useTranslation()
  const runs = useRuns(task.id)
  const bots = useBots(pid)
  const spaces = useSpaces()
  const act = useTaskAction()
  const project = useProject(pid)
  const history = [...(runs.data ?? [])].sort((a, b) => a.startedAt - b.startedAt)
  const lastSkip = task.stepSkips?.at(-1)
  const latest = history.find(r => r.state === 'running') ?? history.at(-1)
  const executorId = latest?.state === 'running' ? latest.botId || task.botId : task.botId || latest?.botId
  const bot = bots.data?.find(b => b.id === executorId)
  const config = task.botPinned == null ? '—' : task.botPinned ? '指定 bot' : '自动分配（bot 池）'
  const environment = spaces.data?.find(s => s.id === (latest?.spaceId || bot?.spaceId))?.name
  const attempt = task.execution?.attempt || history.length
  const push = getTaskPushInfo(task)
  const chip = 'inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1'
  const projectTasks = useTasks(pid)
  const queued = projectTasks.data?.find(x => x.id === task.id) ?? task
  const reason = queueReason(queued)
  const subtasks = projectTasks.data ? (subtasksByParent(projectTasks.data).get(task.id) ?? []) : []
  const summary = parentSummary(task, subtasks)
  const dependents = projectTasks.data?.filter(x => x.id !== task.id && x.deps?.includes(task.id)) ?? []
  const parent = task.parentId ? projectTasks.data?.find((x) => x.id === task.parentId) : undefined
  const hasCompare = task.kind !== 'design' && isMock && (task.state === 'awaiting_merge' || task.state === 'done' || task.state === 'integrating')
  const verification = useVerification(task.id)
  const proto = usePrototypeInfo(task.kind === 'design' ? undefined : task.prototypeId)
  const codeDesign = isCodeDesign(proto.data)
  // Design vs implementation: pair the approved prototype's screenshots with the latest verification's, by name+width (falling back to width).
  const pairs = (proto.data?.screenshots ?? [])
    .filter((p) => p.artifactId)
    .map((p) => ({
      viewport: p.viewport,
      proto: p.artifactId!,
      impl: (
        verification.data?.screenshots.find((v) => v.viewport === p.viewport && v.name === p.name && v.artifactId) ??
        verification.data?.screenshots.find((v) => v.viewport === p.viewport && v.artifactId)
      )?.artifactId,
    }))
    .filter((x) => x.impl)

  return (
    <>
      <TaskToolbar task={task} pid={pid} latest={latest} />
      <div className="space-y-3 border-b bg-card px-3 py-4 @2xl:px-5 @5xl:p-6">
        {task.parentId && (
          <Link
            to="/p/$pid/task/$tid"
            params={{ pid, tid: task.parentId }}
            data-parent-link
            className="-mx-1 inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-md px-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 sm:pointer-fine:min-h-8"
          >
            <CornerLeftUp className="size-4 shrink-0" aria-hidden />
            <span className="shrink-0">{t('subtask.parent')}</span>
            <span className="shrink-0 font-mono tabular-nums">{task.parentId}</span>
            {parent && <span className="min-w-0 truncate text-foreground" title={parent.title}>{parent.title}</span>}
          </Link>
        )}
        <h1 className="text-xl leading-snug font-semibold">{task.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          {summary ? <ParentStatus summary={summary} /> : <TaskStateBadge className="h-7 rounded-full" state={task.state} />}
          <TaskLevels task={task} />
          {task.engineKey === 'api' && <span className={chip}>API 引擎</span>}
          <span className={chip}><Bot className="size-4 shrink-0" />{bot ? botLabel(bot) : '—'}</span>
          <span className={chip}>{task.botPinned == null ? 'bot 池 —' : config}</span>
          <span className={chip}>环境 {environment || '—'}</span>
          <span className={chip}>git branch: {push.branch || '—'} → {task.targetBranch || '—'}</span>
          {push.status === 'unpushed' && (
            <Pill data-push-status="unpushed" tone="warning" className="h-7 rounded-full">
              {t('task.push.unpushed')}
            </Pill>
          )}
          <span className={chip}>{task.updatedAt ? <TimeAgo at={task.updatedAt} /> : '—'}更新</span>
          <span className={chip}>{attempt ? `第 ${attempt} 次运行` : '运行 —'}</span>
          {task.reworkCount > 0 && <Pill tone="warning">{t('task.rework', { count: task.reworkCount })}</Pill>}
        </div>
        <TaskLabels key={task.id} taskId={task.id} projectId={pid} labels={task.labels} />
        {lastSkip && <SkipRecord record={lastSkip} />}
        {task.engineFailure ? <ApiRecovery task={task} /> : task.parkedReason && (
          <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 p-3 text-[13px] text-warning">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{task.parkedReason}</span>
          </p>
        )}
        {!task.engineFailure && <QuotaActions task={queued} />}
        {reason && (
          <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted px-3 py-2.5 text-[13px] leading-relaxed">
            <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-medium text-foreground">
                {queueLabel(queued) || (reason === '马上开始' ? t('task.waitingQueue') : t('task.waitingReason'))}
              </div>
              <p className="text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                <WaitingText text={reason} pid={pid} />
              </p>
            </div>
          </div>
        )}
      </div>
      {task.kind === 'design' && task.prototypeId && (
        <div className="px-3 pt-3 @2xl:px-5 @2xl:pt-5 @5xl:px-6">
          <TaskPrototype key={task.prototypeId} task={task} currentId={task.prototypeId} />
        </div>
      )}
      <div className="grid items-start gap-4 p-3 @2xl:grid-cols-[minmax(0,1fr)_max(14rem,26%)] @2xl:p-5 @5xl:gap-6 @5xl:px-6">
        <div className="min-w-0 space-y-4">
          <DesignSection task={task} pid={pid} />
          <Acceptance criteria={task.criteria ?? []} />
          <DetailCard title="运行记录 & 执行日志" english="Execution Trace" action={
            latest && <Pill tone={runTone[latest.state]} dot>{latest.state === 'running' ? '正在执行' : t(`run.${latest.state}`)}</Pill>
          }>
            {task.stepSkips?.slice().reverse().map((record, i) => <SkipRecord key={i} record={record} />)}
            <QueryView query={runs} loading={<Skeleton className="h-20 w-full rounded-xl" />} empty={lastSkip ? <></> : <p className="text-muted-foreground">暂无运行记录，任务启动后将在这里显示日志</p>}>
              {() => (
                <ol className="max-lg:space-y-2">
                  {history.map(r => <RunRow key={r.id} run={r} spaceName={spaces.data?.find(s => s.id === r.spaceId)?.name} />)}
                </ol>
              )}
            </QueryView>
          </DetailCard>

          {subtasks.length > 0 && <SubtaskSection subtasks={subtasks} pid={pid} bots={bots.data} />}
          {dependents.length > 0 && (
            <Section title={<span className="tabular-nums">{t('subtask.waiting', { count: dependents.length })}</span>}>
              <ul data-dependent-section className="max-lg:space-y-2 lg:space-y-0.5 rounded-xl border bg-card p-1">
                {dependents.map(item => <RelatedTaskRow key={item.id} task={item} pid={pid} />)}
              </ul>
            </Section>
          )}

          {verification.data && verification.data.checks.length > 0 && (
            <Section title={t('task.verification')}>
              <ul className="space-y-2 rounded-xl border bg-card p-1 lg:space-y-1">
                {verification.data.checks.map((c) => <CheckRow key={c.id} check={c} />)}
              </ul>
            </Section>
          )}

          {pairs.length === 0 && verification.data && verification.data.screenshots.some((s) => s.artifactId) && (
            <Section title={t('task.screenshots')}>
              <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3">
                {verification.data.screenshots.filter((s) => s.artifactId).map((s) => (
                  <a key={s.artifactId} href={api.artifactUrl(s.artifactId!)} target="_blank" rel="noreferrer" className="space-y-1.5">
                    <img src={api.artifactUrl(s.artifactId!)} alt={`${s.name} · ${s.viewport}px`} loading="lazy" className={s.viewport > 600 ? 'aspect-video w-full rounded-lg border bg-muted object-cover object-left-top' : 'aspect-[9/16] w-full rounded-lg border bg-muted object-cover object-top'} />
                    <span className="block text-center text-xs text-primary underline underline-offset-2">{s.name} · {s.viewport}px</span>
                  </a>
                ))}
              </div>
            </Section>
          )}

          {pairs.length > 0 && (
            <Section title={t('task.compare')}>
              <div className="space-y-3">
                {pairs.map((x) => (
                  <div key={`${x.proto}-${x.viewport}`} className={x.viewport > 600 ? 'grid gap-3' : 'grid grid-cols-2 gap-3'}>
                    {[{ id: x.proto, label: t('task.prototype') }, { id: x.impl!, label: t('task.implementation') }].map((s) => (
                      <a key={s.id} href={api.artifactUrl(s.id)} target="_blank" rel="noreferrer" className="space-y-1.5">
                        <img src={api.artifactUrl(s.id)} alt={`${s.label} · ${x.viewport}px`} loading="lazy" className={x.viewport > 600 ? 'aspect-video w-full rounded-lg border bg-muted object-cover object-left-top' : 'aspect-[9/16] w-full rounded-lg border bg-muted object-cover object-top'} />
                        <span className="block text-center text-xs text-primary underline underline-offset-2">{s.label} · {x.viewport}px</span>
                      </a>
                    ))}
                  </div>
                ))}
              </div>
            </Section>
          )}

          {hasCompare && pairs.length === 0 && (
            <Section title={t('task.compare')}>
              <div className="grid grid-cols-2 justify-items-center gap-3 rounded-xl border bg-card p-3">
                <figure className="w-full max-w-36 space-y-1.5">
                  <ScreenshotThumb variant="proto" className="aspect-[6/11] w-full" />
                  <figcaption className="text-center text-xs text-muted-foreground">{t('task.prototype')} · 375px</figcaption>
                </figure>
                <figure className="w-full max-w-36 space-y-1.5">
                  <ScreenshotThumb variant="impl" className="aspect-[6/11] w-full" />
                  <figcaption className="text-center text-xs text-muted-foreground">{t('task.implementation')} · 375px</figcaption>
                </figure>
              </div>
            </Section>
          )}

          {task.kind !== 'design' && task.prototypeId && codeDesign && proto.data && (
            <Section title={t('design.sectionTitle')}>
              <CodeDesignCard
                taskId={task.id}
                version={proto.data.version}
                state={proto.data.state}
                note={proto.data.note}
                notes={proto.data.notes}
                feedback={proto.data.feedback}
                branch={proto.data.branch}
                commitSha={proto.data.commitSha}
                commitUrl={proto.data.commitUrl}
                screenshots={proto.data.screenshots}
                canAct={false}
                variant="task"
              />
            </Section>
          )}

          {task.kind !== 'design' && task.prototypeId && !codeDesign && (proto.data || proto.isError) && (
            <Button variant="outline" size="touch" className="w-full" render={<Link to="/proto/$protoId" params={{ protoId: task.prototypeId }} search={{ task: task.id }} />}>
              <ExternalLink />
              {t('chat.viewPrototype')}
            </Button>
          )}

          {task.flags?.length > 0 && (
            <Section title={t('task.flags')}>
              <ul className="space-y-2">
                {task.flags.map((f) => (
                  <li key={f} className="flex items-start gap-2 rounded-lg border bg-card p-3 text-[13px]">
                    <NotebookPen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    {f}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {task.deps?.length > 0 && (
            <Section title={t('task.deps')}>
              <div className="flex flex-wrap gap-2">
                {task.deps.map((d) => (
                  <Link key={d} to="/p/$pid/task/$tid" params={{ pid, tid: d }} className="rounded-md border bg-card px-3 py-2 font-mono text-[13px] hover:bg-accent">
                    {d}
                  </Link>
                ))}
              </div>
            </Section>
          )}

          {task.state === 'awaiting_merge' && (
            <div className="fixed inset-x-0 bottom-[var(--mobile-nav-height,0px)] z-20 border-t bg-background/95 p-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
              <div className="mx-auto flex max-w-3xl gap-2">
                <Button variant="outline" size="touch" className="flex-1" disabled={act.isPending} onClick={() => act.mutate({ taskId: task.id, action: 'back' }, { onSuccess: () => toast(t('toast.done')) })}>
                  {t('task.actions.back')}
                </Button>
                <Button size="touch" className="flex-[2]" disabled={act.isPending} onClick={() => act.mutate({ taskId: task.id, action: 'merge' }, { onSuccess: () => toast.success(t('toast.merged', { task: task.id })) })}>
                  {t('task.actions.merge')}
                </Button>
              </div>
            </div>
          )}
        </div>
        <TaskAside task={task} bot={bot} config={config} repo={project.data?.repo} environment={environment} />
      </div>
    </>
  )
}

function RelatedTaskRow({ task, pid, bots }: { task: Task; pid: string; bots?: TaskBot[] }) {
  const { t } = useTranslation()
  const bot = bots?.find(b => b.id === task.botId)
  const blocked = bots && isBlockedSubtask(task)
  return (
    <li className={blocked ? 'rounded-lg bg-warning/10' : undefined}>
      <Link
        to="/p/$pid/task/$tid"
        params={{ pid, tid: task.id }}
        data-subtask-id={bots ? task.id : undefined}
        className="flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
      >
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block text-[15px] leading-5">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{task.id}</span>{' '}
            {task.title}
          </span>
          {blocked && (
            <span className="block text-[13px] font-medium text-warning [overflow-wrap:anywhere]">
              {blockedReason(task) || t(`taskState.${task.state}`)}
            </span>
          )}
          {bots && (
            <span className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <TaskLevels task={task} />
              <span className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]">
                <Bot className="size-4 shrink-0" aria-hidden />
                <span className="sr-only">执行 bot</span>
                <span>{bot ? botLabel(bot) : task.botId || t('subtask.unassigned')}</span>
              </span>
              <span className="tabular-nums">
                {task.deps?.length ? t('subtask.dependencies', { ids: task.deps.join('、') }) : t('subtask.independent')}
              </span>
            </span>
          )}
        </span>
        <TaskStateBadge state={task.state} className="shrink-0" />
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  )
}

function SubtaskSection({ subtasks, pid, bots = [] }: { subtasks: Task[]; pid: string; bots?: TaskBot[] }) {
  const { t } = useTranslation()
  const hasCanceled = subtasks.some((s) => s.state === 'canceled')
  return (
    <Section title={t('subtask.title')} action={<SubtaskProgressLine subtasks={subtasks} />}>
      <ul data-subtask-section className="space-y-2 rounded-xl border bg-card p-1 lg:space-y-0.5">
        {subtasks.map(item => (
          <RelatedTaskRow key={item.id} task={item} pid={pid} bots={bots} />
        ))}
      </ul>
      {hasCanceled && <p className="px-1 text-xs text-muted-foreground">{t('subtask.canceledHint')}</p>}
    </Section>
  )
}

/** Why the task does (not) get a design, the "skip design" button, and who skipped it (T-20). */
function DesignSection({ task, pid }: { task: DetailTask; pid: string }) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const [confirming, setConfirming] = useState(false)
  const gate = task.skipDesign
  const skip = task.designSkip
  // The other task of the pair: the design task from a dev task, the dev task from a design task.
  const other = task.kind === 'design' ? (gate?.devTask ?? skip?.devTask) : (gate?.designTask ?? skip?.designTask)
  const reasonId = `skip-design-reason-${task.id}`
  const run = () =>
    act.mutate(
      { taskId: task.id, action: 'skip_design' },
      {
        onSuccess: () => {
          setConfirming(false)
          toast(t('task.design.skippedToast', { task: gate?.devTask ?? task.id }))
        },
        onError: (e) => toast.error(e.message),
      },
    )
  return (
    <DetailCard title="设计方案 & 判断依据" english="Design & Logic">
      <div className="space-y-2 rounded-md border border-info/35 bg-info/10 p-3 leading-relaxed">
        <p><InlineMarkdown text={task.designReason || task.summary || task.brief || '—'} /></p>
        {task.designReason && task.summary && task.summary !== task.designReason && <p><InlineMarkdown text={task.summary} /></p>}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-[13px] text-muted-foreground">
        <span>涉及组件　{task.components?.join('、') || '—'}</span>
        <span>修改范围　{task.areas?.join('、') || '—'}</span>
      </div>
      {(other || skip || gate) && <div className="space-y-4">
        <dl className="grid grid-cols-[minmax(88px,104px)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-[15px]">
          {other && (
            <>
              <dt className="text-[13px] text-muted-foreground">{task.kind === 'design' ? t('task.design.devTask') : t('task.design.designTask')}</dt>
              <dd className="m-0 min-w-0">
                <Link to="/p/$pid/task/$tid" params={{ pid, tid: other }} className="font-mono text-[13px] underline-offset-4 hover:underline">
                  {other}
                </Link>
              </dd>
            </>
          )}
          {skip && (
            <>
              <dt className="text-[13px] text-muted-foreground">{t('task.design.skipped')}</dt>
              <dd className="m-0 min-w-0">
                {t('task.design.skippedBy', { who: skip.by === 'person' ? t('task.design.you') : skip.by })}
                <span className="text-muted-foreground"> · </span>
                <time dateTime={new Date(skip.at).toISOString()} className="text-[13px] text-muted-foreground tabular-nums">
                  {new Date(skip.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </time>
              </dd>
            </>
          )}
        </dl>
        {gate && !skip && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button type="button" variant="outline" size="touch" disabled={!gate.allowed || act.isPending} aria-describedby={reasonId} onClick={() => setConfirming(true)}>
              {t('task.design.skip')}
            </Button>
            <p id={reasonId} className="min-w-0 text-[13px] text-muted-foreground">
              {gate.allowed ? t('task.design.skipHint') : gate.reason}
            </p>
          </div>
        )}
      </div>}
      {gate && (
        <Dialog open={confirming} onOpenChange={(o) => !act.isPending && setConfirming(o)}>
          <DialogContent showCloseButton={false} className="sm:max-w-[440px]">
            <DialogTitle>{t('task.design.confirmTitle', { task: gate.devTask })}</DialogTitle>
            <DialogDescription>{t('task.design.confirmDetail', { design: gate.designTask, dev: gate.devTask })}</DialogDescription>
            <DialogFooter>
              <Button type="button" variant="outline" size="touch" disabled={act.isPending} onClick={() => setConfirming(false)}>
                {t('task.design.keepWaiting')}
              </Button>
              <Button type="button" size="touch" disabled={act.isPending} aria-busy={act.isPending} onClick={run}>
                {act.isPending && <Loader2 className="animate-spin" data-icon="inline-start" />}
                {t('task.design.skip')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </DetailCard>
  )
}

const TASK_ID_RE = /(?<![A-Za-z0-9_/-])(T-\d+)(?![A-Za-z0-9_/-])/g

function WaitingText({ text, pid }: { text: string; pid: string }) {
  const parts = text.split(TASK_ID_RE)
  if (parts.length === 1) return <>{text}</>
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <Link
            key={`${part}-${i}`}
            to="/p/$pid/task/$tid"
            params={{ pid, tid: part }}
            className="rounded-sm font-mono text-foreground underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {part}
          </Link>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

function SkipRecord({ record }: { record: StepSkip }) {
  const date = new Date(record.at)
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px] [overflow-wrap:anywhere]">
      <span>已跳过{record.step}，{record.next}</span>
      <span className="text-muted-foreground">{record.by} · {record.source}</span>
      <time className="tabular-nums text-muted-foreground" dateTime={date.toISOString()}>{date.toLocaleString('zh-CN')}</time>
    </p>
  )
}

function RunRow({ run: r, spaceName }: { run: Run; spaceName?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const live = r.state === 'running' || r.state === 'queued'
  const log = useRunLog(open ? r.id : null, live)
  const cancel = useCancelRun()
  return (
    <li className="relative after:pointer-events-none after:absolute after:top-7 after:-bottom-3 after:left-2 after:w-px after:bg-border last:after:hidden">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full gap-3 rounded-md px-1 py-2.5 text-left hover:bg-accent focus-visible:ring-2 active:bg-accent">
        <div className="pt-1.5"><StatusDot tone={runTone[r.state]} pulse={r.state === 'running'} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {r.startedAt ? <TimeAgo at={r.startedAt} /> : '—'}
            <span className="text-[15px] font-medium">{t(`runKind.${r.kind}`)}</span>
            {r.state === 'succeeded' ? <span className="text-xs text-muted-foreground">{t('run.succeeded')}</span> : <Pill tone={runTone[r.state]}>{r.state === 'running' ? '进行中' : t(`run.${r.state}`)}</Pill>}
            <span className="text-xs text-muted-foreground">
              {r.engine}{spaceName ? ` @ ${spaceName}` : ''}{r.minutes ? ` · ${t('task.minutes', { count: r.minutes })}` : ''}
              {r.usage && <RunUsageText usage={r.usage} />}
            </span>
          </div>
          <p className="mt-2 rounded-md bg-muted/70 px-3 py-2 text-[13px] text-muted-foreground">{r.summary || '—'}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <ChevronDown className={open ? 'size-4 rotate-180 text-muted-foreground transition-transform' : 'size-4 text-muted-foreground transition-transform'} />
        </div>
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          <pre aria-label={t('run.log')} className="max-h-72 overflow-auto overscroll-contain rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
            {log.isPending ? '…' : log.isError ? '日志加载失败，请收起后重试' : log.data?.lines?.join('\n') || t('run.noLog')}
          </pre>
          {live && (
            <Button variant="outline" size="touch" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id, { onSuccess: () => toast(t('run.canceled_toast')) })}>
              {t('run.cancel')}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

/** A run's tokens and what they would cost at API prices, after its engine and duration. */
function RunUsageText({ usage: u }: { usage: RunUsage }) {
  if (!u.known) return <span data-run-usage> · 引擎没报用量</span>
  return (
    <span data-run-usage className="tabular-nums">
      {' · '}<Tokens n={u.input + u.output} /> token{u.cost > 0 && ` · ${formatCost(u.cost)}`}
    </span>
  )
}

function CheckRow({ check: c }: { check: CheckResult }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const failed = c.status === 'fail' || c.status === 'error'
  return (
    <li className="rounded-lg px-3 py-2.5">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 font-mono text-[13px] break-all">{c.id}</span>
        {c.criteria && c.criteria.length > 0 && <span className="shrink-0 font-mono text-xs text-muted-foreground">{c.criteria.join(' ')}</span>}
        {c.status === 'pass' ? (
          <span className="inline-flex shrink-0 items-center gap-1 self-center text-xs text-muted-foreground"><Check className="size-3.5" aria-hidden />{t('check.pass')}</span>
        ) : (
          <Pill tone={checkTone[c.status]} className="self-center">{t(`check.${c.status}`)}</Pill>
        )}
      </div>
      {c.status === 'baseline_fail' && <p className="mt-1 text-xs text-muted-foreground">{t('task.baselineHint')}</p>}
      {failed && c.summary && <p className="mt-1 text-[13px] text-destructive">{c.summary}</p>}
      {failed && c.output && (
        <>
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-1 inline-flex min-h-9 items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronDown className={open ? 'size-3.5 rotate-180' : 'size-3.5'} />
            {t('task.showOutput')}
          </button>
          {open && <pre className="mt-1 max-h-56 overflow-auto overscroll-contain rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{c.output}</pre>}
        </>
      )}
    </li>
  )
}
