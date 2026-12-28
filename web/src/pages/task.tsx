import { MotionFold } from '@/components/common/motion-fold'
import { RecipeSetupLink } from '@/components/task/recipe-setup'
import { RelatedRules } from '@/components/task/related-rules'
import { VerificationShots } from '@/components/task/verification-shots'
import { unproven } from '@/lib/criteria'
import { CriteriaGroups, DecisionBox, PMReviewCard, RejectDialog, RejectionHistory, ShotCompare, SteerDialog } from '@/components/task/decision'
import { MemberAvatar } from '@/components/bot/avatar'
import { TaskHeading, TaskToolbar } from '@/components/task/header'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { PageContainer } from '@/components/layout/page-container'
import { InlineMarkdown, Markdown } from '@/components/chat/markdown'
import { EngineLimit, QuotaActions } from '@/components/engine-limit'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Bot, Check, ChevronDown, ChevronRight, CircleAlert, Clock, ExternalLink, Info, ListChecks, ListTree, NotebookPen, Waypoints } from 'lucide-react'
import { Action, Badge, ConfirmDialog, DirectoryRow, Inset, ListRow, SideSheet } from '@/components/patterns'
import { ButtonPreview } from '@/components/patterns/button-preview'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, QueryView, Section, StatusDot, TaskStateBadge, TimeAgo } from '@/components/common'
import { SubtaskProgressLine, TaskLevels, botLabel } from '@/components/task'
import { DetailCard, RecordSections, TaskAside, type DetailTask } from '@/components/task/detail'
import { Tokens } from '@/components/quota'
import { hasValue, runTimeline, taskDependencies } from '@/lib/task-detail'
import { parseFailedInvestigationRun } from '@/lib/investigate-run'
import { cn, formatCost } from '@/lib/utils'
import { CodeDesignCard, isCodeDesign } from '@/components/design/card'
import { TaskPrototype } from '@/components/task/prototype'
import { PlanSection } from '@/components/plan/plan-section'
import { apiReady, engineDisplayName } from '@/lib/types'
import { getTaskPushInfo } from '@/lib/push-status'
import { useIsDesktop } from '@/lib/use-desktop'
import { useTaskUsage, useEngines, useBots, useProject, useCancelRun, usePrototypeInfo, useRunLog, useRuns, useSpaces, useTask, useTaskAction, useTasks, useVerification } from '@/lib/queries'
import { parentSummary, queueLabel, queueReason, isBlockedSubtask, blockedReason, subtasksByParent } from '@/lib/queue'
import { formatBeijingDateTime, formatBeijingFullDateTime, isRawDiagnosticReason, replaceUtcWithBeijing, shortWaitReason } from '@/lib/wait-reason'
import { isMock } from '@/lib/backend'
import type { AcceptanceResult, Bot as TaskBot, CheckResult, CriteriaChange, Run, RunUsage, StepSkip, Task, TaskCheck } from '@/lib/types'
import { formatElapsed, progressText, readAcceptance } from '@/lib/acceptance'
import { type Tone } from '@/lib/status'
import { awaitingDesignText, displayState, isRunningTask } from '@/lib/queue'
import { EvidenceImage } from '@/components/common/evidence-image'
import { SlotLimit } from '@/components/task/slot-limit'

const runTone: Record<Run['state'], Tone> = { queued: 'neutral', running: 'info', succeeded: 'success', failed: 'destructive', lost: 'warning', suspended: 'warning', transient: 'warning', canceled: 'neutral' }

export default function TaskPage() {
  const { t } = useTranslation()
  const { pid, tid } = useParams({ from: '/p/$pid/task/$tid' })
  const task = useTask(tid)
  const desktop = useIsDesktop('(min-width: 769px)')
  return (
    <div className={cn('@container min-h-svh', desktop ? 'bg-(--bg-canvas)' : 'bg-[var(--ui-surface-1)] pb-[calc(5rem+env(safe-area-inset-bottom))]', 'text-sm [overflow-wrap:anywhere]')}>
      {!desktop && !task.data && (
        <PageTopBar
          desktop={false}
          title={`${pid} · 任务详情`}
          mobileSubtitle={task.isError ? `${tid} · 读取任务失败` : task.isPending ? `${tid} · 正在读取任务…` : `${tid} · ${t('task.notFound')}`}
          back="previous"
        />
      )}
      <QueryView
        query={task}
        loading={
          <PageContainer variant="fluid" className="space-y-3">
            <Skeleton className="w-2/3" />
            <Skeleton className="w-full" />
            <Skeleton className="w-3/4" />
          </PageContainer>
        }
        isEmpty={data => data?.projectId !== pid}
        empty={isMock
          ? <EmptyState title="此任务没有演示数据" detail="可返回项目看板查看其他任务" action={
              <Action nativeButton={false} render={<Link to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }} />}>返回看板</Action>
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
    <div className="space-y-2 text-(length:--ui-text-detail)">
      {space && limit && limit.state === 'limited' && <dl><EngineLimit spaceId={space.id} instanceName={instance?.name ?? task.instanceName} spaceName={space.name} engine={limit} standardAction /></dl>}
      {(!task.quotaTarget || limit?.state === 'ok') && <p className="flex items-start gap-2 rounded-lg bg-muted p-3">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning-ink" />
        {task.quotaTarget ? '本地拦截已解除。请确认服务商额度已恢复，再手动重试。'
          : task.engineFailure === 'configuration' && ready ? '配置已补全，可手动重试。' : replaceUtcWithBeijing(task.parkedReason ?? '')}
      </p>}
      {engines.isSuccess && !ready && task.engineFailure !== 'configuration' && <p className="text-muted-foreground">{instance ? '此实例已停用，请启用或重新指派。' : '找不到此实例，请重新指派。'}</p>}
      <div className="flex flex-wrap gap-2">
        <Action variant="ghost" size="responsive" nativeButton={false} render={<Link to="/settings" search={{ section: 'engines' }} />}>去设置</Action>
        {ready && (!task.quotaTarget || limit?.state === 'ok') && <Action variant="primary" busy={retry.isPending}
          onClick={() => retry.mutate({ taskId: task.id, action: 'retry' }, { onError: err => toast.error(err.message) })}>重试</Action>}
      </div>
    </div>
  )
}

function TaskBody({ task, pid }: { task: DetailTask; pid: string }) {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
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
  const checkResults = verification.data?.checks.filter(c => hasValue(c.id)) ?? []
  const configuredChecks = task.checks ?? []
  const checks = [
    ...configuredChecks.map(check => ({
      check: checkResults.find(c => c.id === check.id) ?? { id: check.id, status: 'skip' as const, criteria: check.criteria },
      configured: check,
    })),
    ...checkResults.filter(c => !configuredChecks.some(check => check.id === c.id)).map(check => ({ check, configured: undefined })),
  ]
  const acceptance = readAcceptance(task.acceptanceResult ?? verification.data?.acceptanceResult)
  const proto = usePrototypeInfo(task.kind === 'design' ? undefined : task.prototypeId)
  const designProto = usePrototypeInfo(task.kind === 'design' ? task.prototypeId : undefined)
  const codeDesign = isCodeDesign(proto.data)
  // Design vs implementation: pair the approved prototype's screenshots with the latest verification's, by name+width.
  const [rejectOpen, setRejectOpen] = useState(false)
  const [steerOpen, setSteerOpen] = useState(false)
  const [reassignOpen, setReassignOpen] = useState(false)
  // The page is shaped by what he has to do now (docs/task-detail-content.md): decide, unblock, or nothing.
  const deciding = ['awaiting_merge', 'awaiting_approval'].includes(task.state) && task.kind !== 'parent'
  const working = isRunningTask(task) && latest?.state === 'running'
  const dependents = taskDependencies(task, projectTasks.data ?? []).dependents
  // Verification judges on its own: only work runs take what he adds (steering, #452).
  const runningBot = working && latest && ['dev', 'design', 'plan', 'investigate'].includes(latest.kind) ? bot : undefined
  const pairs = (proto.data?.screenshots ?? [])
    .filter((p) => p.artifactId)
    .map((p) => ({
      viewport: p.viewport,
      proto: p.artifactId!,
      impl: verification.data?.screenshots.find((v) => v.viewport === p.viewport && v.name === p.name && v.artifactId)?.artifactId,
    }))
    .filter((x) => x.impl)

  const decide = task.state === 'awaiting_merge' ? <>
    <Action size="responsive" disabled={act.isPending} onClick={() => setRejectOpen(true)}>打回修改</Action>
    <Action variant="primary" size="responsive" busy={act.isPending}
      onClick={() => act.mutate({ taskId: task.id, action: 'merge' }, { onSuccess: () => toast.success(t('toast.merged', { task: task.id })) })}>
      {unproven(task.criteria ?? []).length ? '确认并合并' : t('task.actions.merge')}
    </Action>
  </> : runningBot ? <Action variant="primary" size="responsive" onClick={() => setSteerOpen(true)}>插话</Action> : undefined
  // Desktop: the task document and its work record are two cards; on a phone both lie flat on the canvas
  // (design Cadora Iris D 01). What the task needs now sits at the foot of the record, or in a bar on a phone.
  const openCriteria = unproven(task.criteria ?? []).length
  const footnote = task.state === 'awaiting_merge' ? (openCriteria ? `仍有 ${openCriteria} 项需要处理` : '合并后任务完成，结果会发到项目群聊')
    : runningBot ? `${latest?.kind === 'verify' ? '验收' : '完成'}后会在项目群聊通知你` : undefined

  return (
    <>
      <TaskToolbar projectName={project.data?.name ?? pid} task={task} pid={pid} latest={latest} reassignOpen={reassignOpen} onReassignOpenChange={setReassignOpen} />
      <div data-task-layout={desktop ? 'flat' : undefined} className={cn('grid content-start', desktop ? 'task-flat' : 'gap-(--ui-space-20)')}>
        <article data-task-document className={cn('min-w-0 [&_[data-pattern-section-header]>h2]:text-(length:--ui-text-card) [&_[data-pattern-section-header]>h2]:font-semibold [&_[data-pattern-section-header]>h2]:text-foreground', desktop ? 'task-flat-main' : 'space-y-6 px-4 pt-3')}>
          <TaskHeading task={task} parent={parent} summary={summary} bot={bot} botName={bot ? botLabel(bot) : executorId} attempt={attempt} layout={desktop ? 'flat' : undefined} />
          <ButtonPreview variants={['secondary', 'ghost']} />
          {desktop && acceptance?.state === 'running' && <AcceptanceProgress result={acceptance} />}
          {deciding && <DecisionBox task={task} dependents={dependents} botName={bot ? botLabel(bot) : undefined} />}
          {working && (
            <div data-working className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3">
              <span className="size-2 shrink-0 animate-pulse rounded-full bg-success" />
              <span className="min-w-0 flex-1 font-medium">{bot ? botLabel(bot) : 'bot'} 正在{latest?.kind === 'verify' ? '验收' : '跑'}{latest?.startedAt ? <> · <TimeAgo at={latest.startedAt} />开始</> : null}</span>
            </div>
          )}
          {runningBot && <SteerDialog task={task} botId={runningBot.id} botName={botLabel(runningBot)} open={steerOpen} onOpenChange={setSteerOpen} />}
          <RejectDialog task={task} open={rejectOpen} onOpenChange={setRejectOpen} prototype={task.state === 'awaiting_approval'} />
          {task.instanceId && !task.quotaTarget && <p className="text-sm font-medium [overflow-wrap:anywhere]">API 引擎 · {task.instanceName}</p>}
          {task.state === 'canceled' ? task.parkedReason?.trim() && (
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">取消原因：{replaceUtcWithBeijing(task.parkedReason)}</p>
          ) : task.engineFailure ? <ApiRecovery task={task} /> : hasValue(task.parkedReason) && (
            <ParkedReasonBox task={task} />
          )}
          {!task.engineFailure && <QuotaActions task={queued} />}
          {hasValue(reason) && (
            <WaitingReasonBox task={queued} reason={reason} pid={pid} onReassign={() => setReassignOpen(true)} />
          )}
          {task.kind === 'design' && task.state === 'awaiting_approval' && designProto.data?.pmReview && (
            <PMReviewCard task={task} review={designProto.data.pmReview} />
          )}
          {task.kind === 'design' && task.prototypeId && (
            <div className="min-w-0">
              <TaskPrototype key={task.prototypeId} task={task} currentId={task.prototypeId} />
            </div>
          )}
          <PlanSection task={task} />
          {task.kind !== 'plan' && <DesignSection task={task} pid={pid} deciding={deciding} />}
          <CriteriaGroups criteria={task.criteria ?? []} verification={verification.data} folded={!deciding && task.state !== 'done'} />
          {subtasks.length > 0 && <SubtaskSection subtasks={subtasks} pid={pid} bots={bots.data} />}
          {verification.data && verification.data.screenshots.some(s => /· 改动[前后]$/.test(s.name))
            ? <ShotCompare verification={verification.data} />
            : verification.data && (verification.data.screenshotIssue || verification.data.screenshots.some(s => s.artifactId && !pairs.some(p => p.impl === s.artifactId))) && (
              <Section title={t('task.screenshots')}>
                <VerificationShots data={verification.data} />
              </Section>
            )}
          <RejectionHistory task={task} />
          <RelatedRules task={task} pid={pid} />

          {pairs.length > 0 && (
            <Section title={t('task.compare')}>
              <div className="space-y-3">
                {pairs.map((x) => (
                  <div key={`${x.proto}-${x.viewport}`} className={x.viewport > 600 ? 'grid gap-3' : 'grid grid-cols-2 gap-3'}>
                    {[{ id: x.proto, label: t('task.prototype') }, { id: x.impl!, label: t('task.implementation') }].map((s) => (
                      <EvidenceImage key={s.id} artifactId={s.id} alt={`${s.label} · ${x.viewport}px`} link caption={`${s.label} · ${x.viewport}px`}
                        className={x.viewport > 600 ? 'aspect-video w-full rounded-lg border object-cover object-left-top' : 'aspect-[9/16] w-full rounded-lg border object-cover object-top'}
                        captionClassName="block text-center text-xs text-primary-ink underline underline-offset-2" />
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
            <Action nativeButton={false} className="self-start" render={<Link to="/proto/$protoId" params={{ protoId: task.prototypeId }} search={{ task: task.id }} />}>
              <ExternalLink />
              {t('chat.viewPrototype')}
            </Action>
          )}

          {isMock && task.kind !== 'design' && task.prototypeId && proto.data === null && (
            <p className="text-muted-foreground">此任务没有演示原型</p>
          )}

          {flags.length > 0 && (
            <Section title={t('task.flags')}>
              <ul className="space-y-2">
                {flags.map((f) => (
                  <li key={f} className="flex items-start gap-2 rounded-lg border bg-card p-3 text-(length:--ui-text-detail)">
                    <NotebookPen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    {f}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {desktop && !deciding && (timeline.length > 0 || working) && (
            <section data-flat-timeline aria-label="执行时间线" className="task-flat-section">
              <h2>执行时间线</h2>
              <ol className="task-flat-timeline">
                {timeline.slice().reverse().map(r => <FlatTimelineRow key={r.id} run={r} bot={bots.data?.find(b => b.id === r.botId)} />)}
              </ol>
            </section>
          )}
          {desktop && (decide || footnote) && (
            <div role="group" aria-label="任务操作" className="task-flat-footer">
              <p>{footnote}</p>
              {decide && <div className="task-flat-footer-actions">{decide}</div>}
            </div>
          )}
        </article>
        <aside data-task-record aria-label="工作记录" className={desktop ? 'task-flat-aside' : 'flex min-w-0 flex-col gap-(--ui-space-24) px-4 pb-6'}>
          {desktop ? <>
            {task.kind === 'plan' && task.plan && <PlanToc version={task.plan.version} />}
            <FlatTaskInfo task={task} bot={bot} botName={bot ? botLabel(bot) : executorId} />
            <ul className="task-flat-rows">
              {deciding && (
                <SheetRow icon={<Clock />} title="执行时间线" count={timeline.length}>
                  {task.criteriaChanges?.map(record => <CriteriaChangeRecord key={record.id} record={record} />)}
                  {task.stepSkips?.slice().reverse().map((record, i) => <SkipRecord key={i} record={record} />)}
                  {timeline.length ? <ol className="iris-timeline">{timeline.map(r => <TimelineRow key={r.id} run={r} bot={bots.data?.find(b => b.id === r.botId)} />)}</ol>
                    : <p className="text-muted-foreground">暂无运行记录，任务启动后将在这里显示日志</p>}
                </SheetRow>
              )}
              <SheetRow icon={<ListTree />} title="运行记录" count={timeline.length}>
                {timeline.length
                  ? <ol>{timeline.map(r => <RunRow key={r.id} run={r} latest={r.id === newest?.id} spaceName={spaces.data?.find(s => s.id === r.spaceId)?.name} />)}</ol>
                  : <p className="text-muted-foreground">暂无运行记录，任务启动后将在这里显示日志</p>}
              </SheetRow>
              {!!checks.length && (
                <SheetRow icon={<ListChecks />} title="检查项" count={checks.length}>
                  <ul className="space-y-2">{checks.map(({ check, configured }) => <CheckRow key={check.id} check={check} configured={configured} />)}</ul>
                </SheetRow>
              )}
              <SheetRow icon={<Waypoints />} title="依赖" count={task.deps.length + dependents.length}>
                {task.deps.length + dependents.length
                  ? <Dependencies task={task} projectTasks={projectTasks.data ?? []} />
                  : <p className="text-muted-foreground">这项任务没有前置任务，也没有任务在等它。</p>}
              </SheetRow>
              <SheetRow icon={<Info />} title="更多信息">
                <TaskTotals task={task} />
                <TaskAside task={task} bot={bot} merged={merged} repo={project.data?.repo} environment={environment} />
              </SheetRow>
            </ul>
          </> : (
            <RecordSections>
              {acceptance?.state === 'running' && <AcceptanceProgress result={acceptance} />}
              <TaskInfo task={task} bot={bot} botName={bot ? botLabel(bot) : executorId} />
              <DetailCard title="执行时间线">
                {task.criteriaChanges?.map(record => <CriteriaChangeRecord key={record.id} record={record} />)}
                {task.stepSkips?.slice().reverse().map((record, i) => <SkipRecord key={i} record={record} />)}
                <QueryView query={runs} loading={<Skeleton className="w-full rounded-xl" />} empty={lastSkip || task.criteriaChanges?.length ? <></> : <p className="text-muted-foreground">暂无运行记录，任务启动后将在这里显示日志</p>}>
                  {() => (
                    <ol className="iris-timeline">
                      {timeline.map(r => <TimelineRow key={r.id} run={r} bot={bots.data?.find(b => b.id === r.botId)} />)}
                    </ol>
                  )}
                </QueryView>
              </DetailCard>
              <TaskTotals task={task} />
              <RunLogRow>
                <DetailCard title="运行记录">
                  <ol>
                    {timeline.map(r => <RunRow key={r.id} run={r} latest={r.id === newest?.id} spaceName={spaces.data?.find(s => s.id === r.spaceId)?.name} />)}
                  </ol>
                </DetailCard>
                {!!checks?.length && (
                  <DetailCard title="检查项">
                    <ul className="space-y-2">
                      {checks.map(({ check, configured }) => <CheckRow key={check.id} check={check} configured={configured} />)}
                    </ul>
                  </DetailCard>
                )}
                <Dependencies task={task} projectTasks={projectTasks.data ?? []} />
                <TaskAside task={task} bot={bot} merged={merged} repo={project.data?.repo} environment={environment} />
              </RunLogRow>
            </RecordSections>
          )}
        </aside>
      </div>
      {!desktop && decide && (
        <div role="group" aria-label="任务操作" className="fixed inset-x-0 bottom-0 z-20 flex gap-(--ui-space-12) border-t border-(--ui-border-card) bg-background px-(--ui-space-20) pt-(--ui-space-12) pb-[calc(var(--ui-space-12)+env(safe-area-inset-bottom))] [&>*:last-child]:flex-1">
          {decide}
        </div>
      )}
    </>
  )
}

function Dependencies({ task, projectTasks }: { task: Task; projectTasks: Task[] }) {
  const pid = task.projectId
  const { deps, dependents } = taskDependencies(task, projectTasks)
  if (!deps.length && !dependents.length) return null
  const link = 'inline-flex min-h-11 items-center rounded-md text-primary-ink hover:bg-accent focus-visible:ring-2 pointer-fine:min-h-7'
  const waiting = `${dependents.length} 个任务在等它`
  return (
    <DetailCard title="依赖关系">
      <Inset>
        {!!deps.length && <ListRow>
          <span className="text-muted-foreground">前置任务：</span>
          {deps.map(tid => <Link key={tid} to="/p/$pid/task/$tid" params={{ pid, tid }} className={link}>{tid}</Link>)}
        </ListRow>}
        {!!dependents.length && <ListRow data-dependent-section>
          <span className="shrink-0 text-muted-foreground">被依赖：</span>
          {dependents.length === 1
            ? <Link to="/p/$pid/task/$tid" params={{ pid, tid: dependents[0].id }} className={link}>{waiting}<ChevronRight className="size-4" /></Link>
            : <details><summary className={link + ' cursor-pointer'}>{waiting}<ChevronDown className="size-4" /></summary>
                <ul>{dependents.map(item => <RelatedTaskRow key={item.id} task={item} pid={pid} />)}</ul>
              </details>}
        </ListRow>}
      </Inset>
    </DetailCard>
  )
}

function RelatedTaskRow({ task, pid, bots }: { task: Task; pid: string; bots?: TaskBot[] }) {
  const { t } = useTranslation()
  const bot = bots?.find(b => b.id === task.botId)
  const blocked = bots && isBlockedSubtask(task)
  return (
    <li className={blocked ? 'rounded-lg bg-warning/10' : undefined}>
      <ListRow
        interactive
        render={<Link to="/p/$pid/task/$tid" params={{ pid, tid: task.id }} />}
        data-subtask-id={bots ? task.id : undefined}
        className="group/related"
      >
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block text-(length:--ui-text-chat) leading-5">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{task.id}</span>{' '}
            {task.title}
          </span>
          {bots && task.state === 'canceled' && task.parkedReason?.trim() && (
            <span className="block text-(length:--ui-text-detail) text-muted-foreground [overflow-wrap:anywhere]">{blockedReason(task)}</span>
          )}
          {blocked && (
            <span className="block text-(length:--ui-text-detail) font-medium text-warning-ink [overflow-wrap:anywhere]">
              {blockedReason(task) || t(`taskState.${displayState(task)}`)}
            </span>
          )}
          {bots && (
            <span className="flex flex-wrap gap-x-3 gap-y-1 text-(length:--ui-text-detail) text-muted-foreground">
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
      </ListRow>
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
function DesignSection({ task, pid, deciding }: { task: DetailTask; pid: string; deciding?: boolean }) {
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
  // Waiting for him, the summary is the decision box's conclusion already.
  const summary = deciding ? undefined : task.summary
  const reason = [task.designReason, summary, task.brief].find(hasValue)
  const components = task.components?.filter(hasValue).join('、')
  const areas = task.areas?.filter(hasValue).join('、')
  if (!reason && !components && !areas && !other && !skip && !gate) return null
  return (
    <DetailCard title="设计方案 & 判断依据" width="wide">
      {reason && <p className="leading-relaxed"><InlineMarkdown text={reason} /></p>}
      {hasValue(summary) && summary !== reason && <p><InlineMarkdown text={summary} /></p>}
      {(components || areas) && <div className="flex flex-wrap gap-x-5 gap-y-1 text-(length:--ui-text-detail) text-muted-foreground">
        {components && <span>涉及组件　{components}</span>}
        {areas && <span>修改范围　{areas}</span>}
      </div>}
      {(other || skip || gate) && <div className="space-y-4">
        <dl className="grid grid-cols-[minmax(88px,104px)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-(length:--ui-text-chat)">
          {other && (
            <>
              <dt className="text-(length:--ui-text-detail) text-muted-foreground">{task.kind === 'design' ? t('task.design.devTask') : t('task.design.designTask')}</dt>
              <dd className="m-0 min-w-0">
                <Link to="/p/$pid/task/$tid" params={{ pid, tid: other }} className="font-mono text-(length:--ui-text-detail) underline-offset-4 hover:underline">
                  {other}
                </Link>
              </dd>
            </>
          )}
          {skip && (
            <>
              <dt className="text-(length:--ui-text-detail) text-muted-foreground">{t('task.design.skipped')}</dt>
              <dd className="m-0 min-w-0">
                {t('task.design.skippedBy', { who: skip.by === 'person' ? t('task.design.you') : skip.by })}
                <span className="text-muted-foreground"> · </span>
                <time dateTime={new Date(skip.at).toISOString()} className="text-(length:--ui-text-detail) text-muted-foreground tabular-nums">
                  {formatBeijingDateTime(skip.at)}
                </time>
              </dd>
            </>
          )}
        </dl>
        {gate && !skip && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Action disabled={!gate.allowed || act.isPending} aria-describedby={reasonId} onClick={() => setConfirming(true)}>
              {t('task.design.skip')}
            </Action>
            <p id={reasonId} className="min-w-0 text-(length:--ui-text-detail) text-muted-foreground">
              {gate.allowed ? t('task.design.skipHint') : gate.reason}
            </p>
          </div>
        )}
      </div>}
      {gate && (
        <ConfirmDialog
          open={confirming}
          onOpenChange={(o) => !act.isPending && setConfirming(o)}
          title={t('task.design.confirmTitle', { task: gate.devTask })}
          description={t('task.design.confirmDetail', { design: gate.designTask, dev: gate.devTask })}
          cancelLabel={t('task.design.keepWaiting')}
          confirmLabel={t('task.design.skip')}
          variant="primary"
          busy={act.isPending}
          onConfirm={run}
        />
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
            className="rounded-sm font-mono text-foreground underline underline-offset-2 outline-none hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50"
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
    <div className="flex items-start gap-1.5 rounded-lg bg-warning/10 p-3 text-(length:--ui-text-detail) text-warning-ink">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className={expandable ? 'font-medium' : undefined}>{expandable ? brief : full}</p>
        {task.kind === 'design' && raw.startsWith('项目没有可预览的服务') && (
          <div className="mt-(--ui-space-8)"><RecipeSetupLink projectId={task.projectId} /></div>
        )}
        {expandable && (
          <details data-reason-detail className="group mt-1.5">
            <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-md text-xs font-medium text-warning-ink/90 select-none hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-fine:min-h-7">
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

function WaitingReasonBox({ task, reason, pid, onReassign }: { task: Task; reason: string; pid: string; onReassign: () => void }) {
  const { t } = useTranslation()
  const full = replaceUtcWithBeijing(reason.trim())
  const brief = shortWaitReason(reason, {
    queueWait: task.queueWait,
    quotaTarget: task.quotaTarget,
    instanceName: task.instanceName,
  })
  const expandable = Boolean(brief && brief !== full && isRawDiagnosticReason(reason))
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted px-3 py-2.5 text-(length:--ui-text-detail) leading-relaxed">
      <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="font-medium text-foreground">
          {queueLabel(task) || (reason === '马上开始' ? t('task.waitingQueue') : t('task.waitingReason'))}
        </div>
        <p className="text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          <WaitingText text={expandable ? brief : full} pid={pid} />
        </p>
        {task.slotLimit && <SlotLimit limit={task.slotLimit} projectId={pid} onReassign={onReassign} />}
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

function checkCommand(check: TaskCheck) {
  if (check.run) return check.run
  if (!check.http) return ''
  const contains = check.http.contains?.length ? ` · 包含 ${check.http.contains.join('、')}` : ''
  return `${check.http.method || 'GET'} ${check.http.url}${contains}`
}

function CriteriaChangeRecord({ record }: { record: CriteriaChange }) {
  return (
    <details className="border-b py-2 text-(length:--ui-text-detail)">
      <summary className="cursor-pointer">
        {record.by === 'pm' ? 'PM' : record.by} 修改了验收标准 · {formatBeijingFullDateTime(record.at)}
      </summary>
      <p className="mt-2">修正检查 {record.failedCheck.id} {record.failedCheck.criteria?.join(' ')}
        {record.failedRunId && ` · ${record.failedRunId}`}。{record.reason}
      </p>
      {([['修改前', record.before], ['修改后', record.after]] as const).map(([label, snapshot]) => (
        <div key={label} className="mt-2 space-y-1">
          <p className="font-medium">{label}</p>
          <ul className="space-y-1">
            {snapshot.criteria.map(c => <li key={c.id}>{c.id} {c.text}</li>)}
            {snapshot.checks.map(c => (
              <li key={c.id} className="text-muted-foreground">
                {c.id} {c.criteria?.join(' ')} <code className="whitespace-pre-wrap">{checkCommand(c)}</code>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </details>
  )
}

function SkipRecord({ record }: { record: StepSkip }) {
  const date = new Date(record.at)
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-(length:--ui-text-detail) [overflow-wrap:anywhere]">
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
    <li className="relative after:pointer-events-none after:absolute after:top-7 after:-bottom-2 after:left-4 after:w-px after:bg-border last:after:hidden">
      <ListRow
        interactive
        render={<button type="button" onClick={() => setExpanded(!open)} aria-expanded={open} />}
        className="w-full text-left"
      >
        <StatusDot tone={r.state !== 'succeeded' ? runTone[r.state] : r.kind === 'dev' ? 'primary' : r.kind === 'integrate' ? 'neutral' : 'success'} pulse={r.state === 'running'} />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-(length:--ui-text-detail) text-muted-foreground">
          <strong className="text-sm font-semibold text-foreground">{r.kind === 'dev' ? '执行' : t(`runKind.${r.kind}`)}</strong>
          {!!r.startedAt && <TimeAgo at={r.startedAt} />}
          {r.state !== 'succeeded' && <Badge tone={r.state === 'running' ? 'running' : runTone[r.state]}>{r.state === 'running' ? '进行中' : t(`run.${r.state}`)}</Badge>}
          {engine && <span className="min-w-0 [overflow-wrap:anywhere]">{engine}{hasValue(spaceName) && ` @ ${spaceName}`}</span>}
          {r.usage?.known && <RunUsageText usage={r.usage} />}
        </span>
        <ChevronDown className={open ? 'size-4 rotate-180 text-muted-foreground transition-transform' : 'size-4 text-muted-foreground transition-transform'} />
      </ListRow>
      <MotionFold open={open}>
        <div className="min-w-0 space-y-2 pb-2 pl-5">
          {failedInv ? (
            <>
              <Inset data-investigation-conclusion className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">调查结论</p>
                <div className="min-w-0 text-sm text-foreground">
                  <Markdown text={failedInv.conclusion} />
                </div>
              </Inset>
              <p data-investigation-error className="text-xs leading-relaxed text-destructive [overflow-wrap:anywhere]">
                错误原因：{failedInv.reason}
              </p>
            </>
          ) : (
            hasValue(r.summary) && <p className="leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{r.summary}</p>
          )}
          <Action variant="ghost" size="compact" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>{showLog ? '收起日志' : '展开日志'}</Action>
          {showLog && (
            <Inset render={<pre aria-label={t('run.log')} />} className="max-h-72 overflow-auto overscroll-contain font-mono text-xs leading-relaxed whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
              {logText}
            </Inset>
          )}
          {live && (
            <Action variant="destructive" busy={cancel.isPending} onClick={() => cancel.mutate(r.id, { onSuccess: () => toast(t('run.canceled_toast')) })}>
              {t('run.cancel')}
            </Action>
          )}
        </div>
      </MotionFold>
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
      <div role="status" className="space-y-2 text-(length:--ui-text-detail) tabular-nums">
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

function CheckRow({ check: c, configured }: { check: CheckResult; configured?: TaskCheck }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const failed = c.status === 'fail' || c.status === 'error' || c.status === 'baseline_fail'
  const unverified = c.status === 'unverified'
  const criteria = c.criteria?.filter(hasValue).join(' ')
  return (
    <ListRow as="li">
      <div className="flex w-full items-baseline gap-2">
        <span className="min-w-0 flex-1 text-sm break-all">{c.id}</span>
        {criteria && <span className="max-w-[40%] font-mono text-xs text-muted-foreground">{criteria}</span>}
        {c.status === 'pass' ? (
          <Badge tone="success" icon={<Check />} className="shrink-0 self-center">{t('check.pass')}</Badge>
        ) : (
          <span className={failed ? 'shrink-0 text-destructive' : unverified ? 'shrink-0 text-warning-ink' : 'shrink-0 text-muted-foreground'}>{failed ? '未通过' : unverified ? t('check.unverified') : '待验证'}</span>
        )}
      </div>
      {configured && <code className="mt-1 block whitespace-pre-wrap text-xs text-muted-foreground">{checkCommand(configured)}</code>}
      {c.status === 'baseline_fail' && <p className="mt-1 text-xs text-muted-foreground">{t('task.baselineHint')}</p>}
      {failed && hasValue(c.summary) && <p className="mt-1 text-(length:--ui-text-detail) text-destructive">{c.summary}</p>}
      {unverified && hasValue(c.summary) && <p className="mt-1 text-(length:--ui-text-detail) text-muted-foreground">{c.summary}</p>}
      {failed && hasValue(c.output) && (
        <>
          <Action variant="ghost" size="compact" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            <ChevronDown className={open ? 'size-3.5 rotate-180' : 'size-3.5'} />
            {t('task.showOutput')}
          </Action>
          {open && (
            <Inset render={<pre />} className="w-full max-h-56 overflow-auto overscroll-contain font-mono text-xs whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
              {c.output}
            </Inset>
          )}
        </>
      )}
    </ListRow>
  )
}

/** Cadora Iris 任务信息: the facts of the task as label / value rows. */
function TaskInfo({ task, bot, botName }: { task: DetailTask; bot?: TaskBot; botName?: string }) {
  const push = getTaskPushInfo(task)
  const levels = [task.priority === 'high' ? '高' : task.priority === 'low' ? '低' : task.priority ? '中' : undefined, task.size === 'large' ? '高' : task.size === 'small' ? '低' : task.size ? '中' : undefined].filter(Boolean).join(' / ')
  const rows: [string, ReactNode][] = [
    ['任务编号', task.id],
    ['执行成员', bot?.name ?? botName ?? '未指派'],
    ['优先级 / 难度', levels || undefined],
    ['最新更新', task.updatedAt ? <TimeAgo at={task.updatedAt} className="text-inherit" /> : undefined],
    ['分支', push.branch || undefined],
    ['提交', push.shortCommit || undefined],
  ]
  return (
    <DetailCard title="任务信息">
      <dl className="grid gap-(--ui-space-16) text-(length:--ui-text-2)">
        {rows.filter(([, value]) => value != null && value !== '').map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4">
            <dt className="text-(--iris-muted)">{label}</dt>
            <dd className="min-w-0 truncate text-end text-(--ui-ink-1) tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </DetailCard>
  )
}

function TimelineRow({ run: r, bot }: { run: Run; bot?: TaskBot }) {
  const { t } = useTranslation()
  const tone = r.state === 'failed' ? 'warning' : r.state === 'running' ? 'running' : r.state === 'succeeded' ? 'success' : 'neutral'
  const verb = r.kind === 'verify' ? '验收' : r.kind === 'design' ? '设计' : r.kind === 'integrate' ? '合并' : '开发'
  const what = r.kind === 'dev' && r.state === 'succeeded' ? '提交修改' : `${verb}${r.state === 'failed' ? '未通过' : r.state === 'running' ? '中' : r.state === 'succeeded' ? '通过' : t(`runState.${r.state}`, { defaultValue: '' })}`
  return (
    <li className="iris-timeline-row" data-tone={tone}>
      <span className="iris-timeline-dot" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-(length:--ui-text-2) leading-5 whitespace-pre text-(--ui-ink-1)">{bot?.name ?? r.botId ?? '系统'}  ·  {what}</p>
        {r.summary && <p className="mt-1 truncate text-(length:--ui-text-3) leading-4 text-(--iris-muted)">{r.summary}</p>}
      </div>
      {r.startedAt ? <TimeAgo at={r.startedAt} className="shrink-0 text-(length:--ui-text-3) text-(--iris-muted)" /> : null}
    </li>
  )
}

function TaskTotals({ task }: { task: DetailTask }) {
  const usage = useTaskUsage(task.id)
  return (
    <dl className="grid gap-(--ui-space-16) text-(length:--ui-text-2)">
      <div className="flex justify-between gap-4"><dt className="text-(--iris-muted)">已记录费用</dt><dd className="text-(--ui-ink-1) tabular-nums">{usage.data && usage.data.cost > 0 ? `$${usage.data.cost.toFixed(2)}` : '—'}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-(--iris-muted)">打回次数</dt><dd className="text-(--ui-ink-1) tabular-nums">{task.reworkCount ?? 0} 次</dd></div>
    </dl>
  )
}

function RunLogRow({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <>
    <ul><li><DirectoryRow icon={<ListTree />} title="查看运行日志" aria-haspopup="dialog" onClick={() => setOpen(true)} /></li></ul>
    <SideSheet open={open} onOpenChange={setOpen} title="运行日志" className="data-[side=right]:sm:max-w-(--ui-card-w-standard)">
      <div className="grid gap-6">{children}</div>
    </SideSheet>
  </>
}

function FlatTaskInfo({ task, bot, botName }: { task: DetailTask; bot?: TaskBot; botName?: string }) {
  const push = getTaskPushInfo(task)
  const levels = [task.priority === 'high' ? '高' : task.priority === 'low' ? '低' : task.priority ? '中' : undefined, task.size === 'large' ? '高' : task.size === 'small' ? '低' : task.size ? '中' : undefined].filter(Boolean).join(' / ')
  const rows: [string, ReactNode][] = [
    ['负责人', <span className="flex min-w-0 items-center gap-(--ui-space-8)">{bot && <MemberAvatar bot={bot} size={20} />}<span className="truncate">{bot?.name ?? botName ?? '未指派'}</span></span>],
    ['优先级', levels || undefined],
    ['更新', task.updatedAt ? <TimeAgo at={task.updatedAt} className="text-inherit" /> : undefined],
    ['分支', push.branch || undefined],
    ['提交', push.shortCommit || undefined],
  ]
  return (
    <section className="task-flat-info" aria-label="任务信息">
      <h2>任务信息</h2>
      <dl>
        {rows.filter(([, value]) => value != null && value !== '').map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </section>
  )
}

function FlatTimelineRow({ run: r, bot }: { run: Run; bot?: TaskBot }) {
  const { t } = useTranslation()
  const verb = r.kind === 'verify' ? '验收' : r.kind === 'design' ? '设计' : r.kind === 'integrate' ? '合并' : '开发'
  const what = r.kind === 'dev' && r.state === 'succeeded' ? '提交修改' : `${verb}${r.state === 'failed' ? '未通过' : r.state === 'running' ? '中' : r.state === 'succeeded' ? '通过' : t(`runState.${r.state}`, { defaultValue: '' })}`
  return (
    <li data-tone={r.state}>
      {bot ? <MemberAvatar bot={bot} size={22} /> : <Bot className="size-5 text-(--iris-muted)" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-(--ui-space-8)">
          <strong>{bot?.name ?? r.botId ?? '系统'}</strong>
          {r.startedAt ? <TimeAgo at={r.startedAt} className="ms-auto shrink-0 text-(length:--ui-text-3) text-(--iris-muted)" /> : null}
        </p>
        <p className="mt-(--ui-space-4) text-(--ui-ink-2) [overflow-wrap:anywhere]">{r.summary || what}</p>
      </div>
    </li>
  )
}

/** Cadora Work Views: a row of the task's side column that opens its record in a side sheet. */
function SheetRow({ icon, title, count, children }: { icon: ReactNode; title: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <li>
    <DirectoryRow icon={icon} title={title} end={count != null ? <span className="tabular-nums">{count}</span> : undefined} aria-haspopup="dialog" onClick={() => setOpen(true)} />
    <SideSheet open={open} onOpenChange={setOpen} title={title} className="data-[side=right]:sm:max-w-(--ui-card-w-standard)">
      <div className="grid gap-6">{children}</div>
    </SideSheet>
  </li>
}

/** Cadora Work Views W02: "本页目录" for the plan's sections; follows the reading position. */
function PlanToc({ version }: { version: number }) {
  const [items, setItems] = useState<{ id: string; title: string }[]>([])
  const [active, setActive] = useState('')
  useEffect(() => {
    const blocks = [...document.querySelectorAll<HTMLElement>('#technical-plan [data-plan-block]')]
    setItems(blocks.map(block => ({ id: block.id, title: block.querySelector('h3')?.textContent ?? '' })))
    const seen = new Map<string, boolean>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting)
      const first = blocks.find(block => seen.get(block.id))
      if (first) setActive(first.id)
    }, { rootMargin: '-96px 0px -40% 0px' })
    blocks.forEach(block => observer.observe(block))
    return () => observer.disconnect()
  }, [version])
  if (!items.length) return null
  return (
    <nav aria-label="本页目录" className="task-flat-toc">
      <h2>本页目录</h2>
      <ul>
        {items.map(item => (
          <li key={item.id}>
            <button type="button" aria-current={active === item.id ? 'location' : undefined}
              onClick={() => { setActive(item.id); document.getElementById(item.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }}>
              {item.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
