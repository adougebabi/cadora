import { VerificationShots } from '@/components/task/verification-shots'
import { MemberAvatar } from '@/components/bot/avatar'
import { TaskHeading, TaskToolbar } from '@/components/task/header'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { InlineMarkdown, Markdown } from '@/components/chat/markdown'
import { EngineLimit, QuotaActions } from '@/components/engine-limit'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Bot, Check, ChevronDown, ChevronRight, CircleAlert, Clock, ExternalLink, Loader2, NotebookPen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, Pill, QueryView, Section, StatusDot, TaskStateBadge, TimeAgo } from '@/components/common'
import { SubtaskProgressLine, TaskLevels, botLabel } from '@/components/task'
import { Acceptance, DetailCard, TaskAside, type DetailTask } from '@/components/task/detail'
import { Tokens } from '@/components/quota'
import { hasValue, runTimeline, taskDependencies } from '@/lib/task-detail'
import { parseFailedInvestigationRun } from '@/lib/investigate-run'
import { formatCost } from '@/lib/utils'
import { CodeDesignCard, isCodeDesign } from '@/components/design/card'
import { TaskPrototype } from '@/components/task/prototype'
import { PlanSection } from '@/components/plan/plan-section'
import { apiReady, engineDisplayName } from '@/lib/types'
import { useIsDesktop } from '@/lib/use-desktop'
import { useEngines, useBots, useProject, useCancelRun, usePrototypeInfo, useRunLog, useRuns, useSpaces, useTask, useTaskAction, useTasks, useVerification } from '@/lib/queries'
import { parentSummary, queueLabel, queueReason, isBlockedSubtask, blockedReason, subtasksByParent } from '@/lib/queue'
import { formatBeijingDateTime, formatBeijingFullDateTime, isRawDiagnosticReason, replaceUtcWithBeijing, shortWaitReason } from '@/lib/wait-reason'
import { api, isMock } from '@/lib/backend'
import type { AcceptanceResult, Bot as TaskBot, CheckResult, Run, RunUsage, StepSkip, Task } from '@/lib/types'
import { formatElapsed, progressText, readAcceptance } from '@/lib/acceptance'
import { type Tone } from '@/lib/status'
import { awaitingDesignText, displayState } from '@/lib/queue'

const runTone: Record<Run['state'], Tone> = { queued: 'neutral', running: 'info', succeeded: 'success', failed: 'destructive', lost: 'warning', suspended: 'warning', transient: 'warning', canceled: 'neutral' }

export default function TaskPage() {
  const { t } = useTranslation()
  const { pid, tid } = useParams({ from: '/p/$pid/task/$tid' })
  const task = useTask(tid)
  const desktop = useIsDesktop('(min-width: 769px)')
  return (
    <div className="@container min-h-svh bg-card max-[769px]:pb-[calc(5rem+env(safe-area-inset-bottom))] text-sm [overflow-wrap:anywhere]">
      {!desktop && !task.data && (
        <MobilePageHeader title={`${pid} · 任务详情`}
          subtitle={task.isError ? `${tid} · 读取任务失败` : task.isPending ? `${tid} · 正在读取任务…` : `${tid} · ${t('task.notFound')}`}
        />
      )}
      <QueryView
        query={task}
        loading={
          <div className="space-y-3 p-4">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        }
        isEmpty={data => isMock && data?.projectId !== pid}
        empty={isMock
          ? <EmptyState title="此任务没有演示数据" detail="可返回项目看板查看其他任务" action={
              <Button variant="outline" size="touch" render={<Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} />}>返回看板</Button>
            } />
          : <EmptyState title={t('task.notFound')} />}
      >
        {(data) => <TaskBody key={tid} task={data!} pid={pid} />}
      </QueryView>
    </div>
  )
}

function ApiRecovery({ task }: { task: Task }) {
  const engines = useEngines()
  const spaces = useSpaces()
  const retry = useTaskAction()
  const space = spaces.data?.find(s => s.id === task.quotaTarget?.spaceId)
  const limit = space?.engines.find(e => task.instanceId ? e.instanceId === task.instanceId : e.name === task.quotaTarget?.name)
  const instance = engines.data?.find(e => e.key === task.instanceId)?.instance
  const ready = instance?.enabled && apiReady(instance)
  return (
    <div className="space-y-2 text-[13px]">
      {space && limit && limit.state === 'limited' && <dl><EngineLimit spaceId={space.id} instanceName={instance?.name ?? task.instanceName} spaceName={space.name} engine={limit} /></dl>}
      {(!task.quotaTarget || limit?.state === 'ok') && <p className="flex items-start gap-2 rounded-lg bg-muted p-3">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        {task.quotaTarget ? '本地拦截已解除。请确认服务商额度已恢复，再手动重试。'
          : task.engineFailure === 'configuration' && ready ? '配置已补全，可手动重试。' : replaceUtcWithBeijing(task.parkedReason ?? '')}
      </p>}
      {engines.isSuccess && !ready && task.engineFailure !== 'configuration' && <p className="text-muted-foreground">{instance ? '此实例已停用，请启用或重新指派。' : '找不到此实例，请重新指派。'}</p>}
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
  const history = runs.data ?? []
  const { timeline, newest } = runTimeline(history)
  const lastSkip = task.stepSkips?.at(-1)
  const latest = history.find(r => r.state === 'running') ?? newest
  const executorId = latest?.state === 'running' ? latest.botId || task.botId : task.botId || latest?.botId
  const bot = bots.data?.find(b => b.id === executorId)
  const merged = task.state === 'done' && (Boolean(task.commitSha && task.pushed) || history.some(run => run.kind === 'integrate' && run.state === 'succeeded'))
  const environment = spaces.data?.find(s => s.id === (latest?.spaceId || bot?.spaceId))?.name
  const attempt = task.execution?.attempt || history.length
  const projectTasks = useTasks(pid)
  const queued = projectTasks.data?.find(x => x.id === task.id) ?? task
  const reason = awaitingDesignText(task) || awaitingDesignText(queued) || queueReason(queued)
  const subtasks = projectTasks.data ? (subtasksByParent(projectTasks.data).get(task.id) ?? []) : []
  const summary = parentSummary(task, subtasks)
  const flags = task.flags?.filter(hasValue) ?? []
  const parent = task.parentId ? projectTasks.data?.find((x) => x.id === task.parentId) : undefined
  const verification = useVerification(task.id)
  const checks = verification.data?.checks.filter(c => hasValue(c.id))
  const acceptance = readAcceptance(task.acceptanceResult ?? verification.data?.acceptanceResult)
  const proto = usePrototypeInfo(task.kind === 'design' ? undefined : task.prototypeId)
  const codeDesign = isCodeDesign(proto.data)
  // Design vs implementation: pair the approved prototype's screenshots with the latest verification's, by name+width.
  const pairs = (proto.data?.screenshots ?? [])
    .filter((p) => p.artifactId)
    .map((p) => ({
      viewport: p.viewport,
      proto: p.artifactId!,
      impl: verification.data?.screenshots.find((v) => v.viewport === p.viewport && v.name === p.name && v.artifactId)?.artifactId,
    }))
    .filter((x) => x.impl)

  return (
    <>
      <TaskToolbar projectName={project.data?.name ?? pid} task={task} pid={pid} latest={latest} />
      <div className="grid content-start @4xl:content-stretch @4xl:min-h-[calc(100dvh-60px)] @4xl:grid-cols-[minmax(0,1fr)_max(360px,35%)]">
        <div className="contents @4xl:block @4xl:min-w-0 @4xl:space-y-6 @4xl:p-6">
          <div className="min-w-0 space-y-5 @max-4xl:px-4 @max-4xl:pt-3">
            <TaskHeading task={task} parent={parent} summary={summary} bot={bot} botName={bot ? botLabel(bot) : executorId} attempt={attempt} />
            {task.instanceId && !task.quotaTarget && <p className="text-sm font-medium [overflow-wrap:anywhere]">API 引擎 · {task.instanceName}</p>}
            {task.state === 'canceled' ? task.parkedReason?.trim() && (
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">取消原因：{replaceUtcWithBeijing(task.parkedReason)}</p>
            ) : task.engineFailure ? <ApiRecovery task={task} /> : hasValue(task.parkedReason) && (
              <ParkedReasonBox task={task} />
            )}
            {!task.engineFailure && <QuotaActions task={queued} />}
            {hasValue(reason) && (
              <WaitingReasonBox task={queued} reason={reason} pid={pid} />
            )}
            {task.kind === 'design' && task.prototypeId && (
              <div className="min-w-0">
                <TaskPrototype key={task.prototypeId} task={task} currentId={task.prototypeId} />
              </div>
            )}
            <PlanSection task={task} />
            {task.kind !== 'plan' && <DesignSection task={task} pid={pid} />}
            <Acceptance criteria={task.criteria ?? []} />
            {subtasks.length > 0 && <SubtaskSection subtasks={subtasks} pid={pid} bots={bots.data} />}
            {verification.data && (verification.data.screenshotIssue || verification.data.screenshots.some(s => s.artifactId && !pairs.some(p => p.impl === s.artifactId))) && (
              <Section title={t('task.screenshots')}>
                <VerificationShots data={verification.data} />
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

            {task.kind !== 'design' && task.prototypeId && codeDesign && proto.data && (
              <Section title={t('design.sectionTitle')}>
                <CodeDesignCard
                  taskId={task.id}
                  version={proto.data.version}
                  state={proto.data.state}
                  note={proto.data.note}
                  notes={proto.data.notes}
                  feedback={proto.data.feedback} feedbackImages={proto.data.feedbackImages}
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

            {isMock && task.kind !== 'design' && task.prototypeId && proto.data === null && (
              <p className="text-muted-foreground">此任务没有演示原型</p>
            )}

            {flags.length > 0 && (
              <Section title={t('task.flags')}>
                <ul className="space-y-2">
                  {flags.map((f) => (
                    <li key={f} className="flex items-start gap-2 rounded-lg border bg-card p-3 text-[13px]">
                      <NotebookPen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      {f}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {task.state === 'awaiting_merge' && (
              <div className="min-w-0">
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
          <div className="min-w-0 @max-4xl:order-last @max-4xl:p-4">
            <DetailCard title="执行时间线">
              {task.stepSkips?.slice().reverse().map((record, i) => <SkipRecord key={i} record={record} />)}
              <QueryView query={runs} loading={<Skeleton className="h-20 w-full rounded-xl" />} empty={lastSkip ? <></> : <p className="text-muted-foreground">暂无运行记录，任务启动后将在这里显示日志</p>}>
                {() => (
                  <ol>
                    {timeline.map(r => <RunRow key={r.id} run={r} latest={r.id === newest?.id} spaceName={spaces.data?.find(s => s.id === r.spaceId)?.name} />)}
                  </ol>
                )}
              </QueryView>
            </DetailCard>
          </div>
        </div>
        <aside className="min-w-0 space-y-5 p-4 @4xl:bg-muted/40 @4xl:p-5 @5xl:p-6">
          {acceptance?.state === 'running' && <AcceptanceProgress result={acceptance} />}
          {!!checks?.length && (
            <DetailCard title="检查项">
              <ul className="space-y-2">
                {checks.map(c => <CheckRow key={c.id} check={c} />)}
              </ul>
            </DetailCard>
          )}
          <Dependencies task={task} projectTasks={projectTasks.data ?? []} />
          <TaskAside task={task} bot={bot} merged={merged} repo={project.data?.repo} environment={environment} />
        </aside>
      </div>
    </>
  )
}

function Dependencies({ task, projectTasks }: { task: Task; projectTasks: Task[] }) {
  const pid = task.projectId
  const { deps, dependents } = taskDependencies(task, projectTasks)
  if (!deps.length && !dependents.length) return null
  const link = 'inline-flex min-h-11 items-center rounded-md text-primary hover:bg-accent focus-visible:ring-2 pointer-fine:min-h-7'
  const waiting = `${dependents.length} 个任务在等它`
  return (
    <DetailCard title="依赖关系">
      <div className="space-y-1">
        {!!deps.length && <div className="flex flex-wrap items-center gap-x-2">
          <span className="text-muted-foreground">前置任务：</span>
          {deps.map(tid => <Link key={tid} to="/p/$pid/task/$tid" params={{ pid, tid }} className={link}>{tid}</Link>)}
        </div>}
        {!!dependents.length && <div data-dependent-section className="flex items-baseline gap-2">
          <span className="shrink-0 text-muted-foreground">被依赖：</span>
          {dependents.length === 1
            ? <Link to="/p/$pid/task/$tid" params={{ pid, tid: dependents[0].id }} className={link}>{waiting}<ChevronRight className="size-4" /></Link>
            : <details><summary className={link + ' cursor-pointer'}>{waiting}<ChevronDown className="size-4" /></summary>
                <ul>{dependents.map(item => <RelatedTaskRow key={item.id} task={item} pid={pid} />)}</ul>
              </details>}
        </div>}
      </div>
    </DetailCard>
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
        className="group/related flex min-h-11 cursor-pointer items-center gap-2 overflow-hidden rounded-lg [--radius:8px] px-3 py-2 outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
      >
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block text-[15px] leading-5">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{task.id}</span>{' '}
            {task.title}
          </span>
          {bots && task.state === 'canceled' && task.parkedReason?.trim() && (
            <span className="block text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{blockedReason(task)}</span>
          )}
          {blocked && (
            <span className="block text-[13px] font-medium text-warning [overflow-wrap:anywhere]">
              {blockedReason(task) || t(`taskState.${displayState(task)}`)}
            </span>
          )}
          {bots && (
            <span className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <TaskLevels task={task} />
              <span data-icon-hint className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]">
                {bot ? <MemberAvatar bot={bot} completed={task.state === 'done'} size={16} /> : <Bot className="size-4 shrink-0" aria-label="执行 bot" />}
                <span>{bot ? botLabel(bot) : task.botId || t('subtask.unassigned')}</span>
              </span>
              <span className="tabular-nums">
                {task.deps?.length ? t('subtask.dependencies', { ids: task.deps.join('、') }) : t('subtask.independent')}
              </span>
            </span>
          )}
        </span>
        <TaskStateBadge state={displayState(task)} className="shrink-0" />
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/related:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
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
  const pairedId = task.kind === 'design' ? (gate?.devTask ?? skip?.devTask) : (gate?.designTask ?? skip?.designTask)
  const other = hasValue(pairedId) && pairedId !== task.parentId ? pairedId : undefined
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
  const reason = [task.designReason, task.summary, task.brief].find(hasValue)
  const components = task.components?.filter(hasValue).join('、')
  const areas = task.areas?.filter(hasValue).join('、')
  if (!reason && !components && !areas && !other && !skip && !gate) return null
  return (
    <DetailCard title="设计方案 & 判断依据" muted>
      {reason && <p className="leading-relaxed"><InlineMarkdown text={reason} /></p>}
      {hasValue(task.summary) && task.summary !== reason && <p><InlineMarkdown text={task.summary} /></p>}
      {(components || areas) && <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
        {components && <span>涉及组件　{components}</span>}
        {areas && <span>修改范围　{areas}</span>}
      </div>}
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
                  {formatBeijingDateTime(skip.at)}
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

function ParkedReasonBox({ task }: { task: Task }) {
  const raw = task.parkedReason?.trim() ?? ''
  const full = replaceUtcWithBeijing(raw)
  const brief = shortWaitReason(raw, {
    queueWait: task.queueWait,
    quotaTarget: task.quotaTarget,
    instanceName: task.instanceName,
  })
  const expandable = Boolean(brief && brief !== full)
  return (
    <div className="flex items-start gap-1.5 rounded-lg bg-warning/10 p-3 text-[13px] text-warning">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className={expandable ? 'font-medium' : undefined}>{expandable ? brief : full}</p>
        {expandable && (
          <details data-reason-detail className="group mt-1.5">
            <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-md text-xs font-medium text-warning/90 select-none hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-fine:min-h-7">
              展开完整原因与探测日志
              <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-foreground/85 tabular-nums select-text [overflow-wrap:anywhere]">
              {full}
            </p>
          </details>
        )}
      </div>
    </div>
  )
}

function WaitingReasonBox({ task, reason, pid }: { task: Task; reason: string; pid: string }) {
  const { t } = useTranslation()
  const full = replaceUtcWithBeijing(reason.trim())
  const brief = shortWaitReason(reason, {
    queueWait: task.queueWait,
    quotaTarget: task.quotaTarget,
    instanceName: task.instanceName,
  })
  const expandable = Boolean(brief && brief !== full && isRawDiagnosticReason(reason))
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted px-3 py-2.5 text-[13px] leading-relaxed">
      <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="font-medium text-foreground">
          {queueLabel(task) || (reason === '马上开始' ? t('task.waitingQueue') : t('task.waitingReason'))}
        </div>
        <p className="text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          <WaitingText text={expandable ? brief : full} pid={pid} />
        </p>
        {expandable && (
          <details data-reason-detail className="group pt-1">
            <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-md text-xs font-medium text-foreground/80 select-none hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-fine:min-h-7">
              展开完整原因与探测日志
              <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground tabular-nums select-text [overflow-wrap:anywhere]">
              <WaitingText text={full} pid={pid} />
            </p>
          </details>
        )}
      </div>
    </div>
  )
}

function SkipRecord({ record }: { record: StepSkip }) {
  const date = new Date(record.at)
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px] [overflow-wrap:anywhere]">
      <span>已跳过{record.step}，{record.next}</span>
      <span className="text-muted-foreground">{record.by} · {record.source}</span>
      <time className="tabular-nums text-muted-foreground" dateTime={date.toISOString()}>{formatBeijingFullDateTime(record.at)}</time>
    </p>
  )
}

function RunRow({ run: r, spaceName, latest }: { run: Run; spaceName?: string; latest: boolean }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<boolean>()
  const [showLog, setShowLog] = useState(false)
  const open = expanded ?? latest
  const live = r.state === 'running' || r.state === 'queued'
  const log = useRunLog(open && showLog ? r.id : null, live)
  const cancel = useCancelRun()
  const engines = useEngines()
  const engine = hasValue(r.engine) ? engineDisplayName(r.engine, engines.data) : ''
  const failedInv = parseFailedInvestigationRun(r, log.data?.lines)
  const logText = log.isPending
    ? '…'
    : log.isError
      ? '日志加载失败，请收起后重试'
      : failedInv
        ? failedInv.logLines.join('\n') || `错误：${failedInv.reason}`
        : log.data?.lines?.join('\n') || t('run.noLog')
  return (
    <li className="relative after:pointer-events-none after:absolute after:top-7 after:-bottom-2 after:left-[9px] after:w-px after:bg-border last:after:hidden">
      <button onClick={() => setExpanded(!open)} aria-expanded={open} className="flex min-h-11 w-full items-start gap-2 rounded-md px-1 py-2 text-left hover:bg-accent focus-visible:ring-2 active:bg-accent pointer-fine:min-h-9">
        <span className="flex pt-1.5"><StatusDot tone={r.state !== 'succeeded' ? runTone[r.state] : r.kind === 'dev' ? 'primary' : r.kind === 'integrate' ? 'neutral' : 'success'} pulse={r.state === 'running'} /></span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
          <strong className="text-sm font-semibold text-foreground">{r.kind === 'dev' ? '执行' : t(`runKind.${r.kind}`)}</strong>
          {!!r.startedAt && <TimeAgo at={r.startedAt} />}
          {r.state !== 'succeeded' && <Pill tone={runTone[r.state]}>{r.state === 'running' ? '进行中' : t(`run.${r.state}`)}</Pill>}
          {engine && <span className="min-w-0 [overflow-wrap:anywhere]">{engine}{hasValue(spaceName) && ` @ ${spaceName}`}</span>}
          {r.usage?.known && <RunUsageText usage={r.usage} />}
        </span>
        <ChevronDown className={open ? 'size-4 rotate-180 text-muted-foreground transition-transform' : 'size-4 text-muted-foreground transition-transform'} />
      </button>
      {open && (
        <div className="min-w-0 space-y-2 pb-2 pl-5">
          {failedInv ? (
            <>
              <div data-investigation-conclusion className="min-w-0 space-y-1.5 rounded-lg border bg-card px-3 py-2.5">
                <p className="text-xs font-medium text-muted-foreground">调查结论</p>
                <div className="min-w-0 text-sm text-foreground">
                  <Markdown text={failedInv.conclusion} />
                </div>
              </div>
              <p data-investigation-error className="text-xs leading-relaxed text-destructive [overflow-wrap:anywhere]">
                错误原因：{failedInv.reason}
              </p>
            </>
          ) : (
            hasValue(r.summary) && <p className="leading-relaxed [overflow-wrap:anywhere]">{r.summary}</p>
          )}
          <button className="min-h-11 rounded-md text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 pointer-fine:min-h-7" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>{showLog ? '收起日志' : '展开日志'}</button>
          {showLog && <pre aria-label={t('run.log')} className="max-h-72 min-w-0 overflow-auto overscroll-contain rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
            {logText}
          </pre>}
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
  return (
    <span data-run-usage className="tabular-nums">
      <Tokens n={u.input + u.output} /> token{u.cost > 0 && ` · ${formatCost(u.cost)}`}
    </span>
  )
}

/** A verification in progress (T-328 C4): which check it is on and how long it has run; unknown stays 未知. */
function AcceptanceProgress({ result }: { result: AcceptanceResult }) {
  const step = progressText(result)
  const pct = result.total ? Math.round((Math.max(0, (result.current ?? 1) - 1) / result.total) * 100) : undefined
  return (
    <DetailCard title="验收进度">
      <div role="status" className="space-y-2 text-[13px] tabular-nums">
        <p className="flex items-baseline justify-between gap-2">
          <span className="text-foreground">{step ? `正在跑${step}` : '正在准备验收环境'}</span>
          <span className="text-muted-foreground">已运行 {formatElapsed(result.elapsedSec) ?? '未知'}</span>
        </p>
        {pct !== undefined && (
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    </DetailCard>
  )
}

function CheckRow({ check: c }: { check: CheckResult }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const failed = c.status === 'fail' || c.status === 'error' || c.status === 'baseline_fail'
  const unverified = c.status === 'unverified'
  const criteria = c.criteria?.filter(hasValue).join(' ')
  return (
    <li className="rounded-lg py-0.5">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 text-sm break-all">{c.id}</span>
        {criteria && <span className="max-w-[40%] font-mono text-xs text-muted-foreground">{criteria}</span>}
        {c.status === 'pass' ? (
          <span className="inline-flex shrink-0 items-center gap-1 self-center text-[13px] text-success"><Check className="size-3.5" aria-hidden />{t('check.pass')}</span>
        ) : (
          <span className={failed ? 'shrink-0 text-destructive' : unverified ? 'shrink-0 text-warning' : 'shrink-0 text-muted-foreground'}>{failed ? '未通过' : unverified ? t('check.unverified') : '待验证'}</span>
        )}
      </div>
      {c.status === 'baseline_fail' && <p className="mt-1 text-xs text-muted-foreground">{t('task.baselineHint')}</p>}
      {failed && hasValue(c.summary) && <p className="mt-1 text-[13px] text-destructive">{c.summary}</p>}
      {unverified && hasValue(c.summary) && <p className="mt-1 text-[13px] text-muted-foreground">{c.summary}</p>}
      {failed && hasValue(c.output) && (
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
