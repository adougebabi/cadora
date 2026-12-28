import { useState, type ReactNode } from 'react'
import { Check, ChevronRight, CircleHelp, CornerDownRight, Minus, ShieldCheck, X } from 'lucide-react'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Action, ModalDialog, SideSheet } from '@/components/patterns'
import { EvidenceImage } from '@/components/common/evidence-image'
import { DialogTrigger } from '@/components/ui/dialog'
import { useProjects, useTask, useTaskAction } from '@/lib/queries'
import { ApiError } from '@/lib/http'
import { commitHref } from '@/lib/repo-links'
import { acceptanceComparison, failedItems, formatElapsed, progressText, unverifiedItems } from '@/lib/acceptance'
import type { AcceptanceItem, AcceptanceResult, Bot, ResultCardMessage, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardText, ChatCardTitle, ChatStatusHead, useGroupChatLayout } from './card'
import { MentionChip, RepoLink, useFreshReferences } from './references'
import { RunLog } from './replies'
import { RunningCard, RunTimer } from './running-card'
import { TaskChip } from './thinking'

type Props = {
  m: ResultCardMessage
  result: AcceptanceResult
  task?: Task
  lookup?: (id: string) => Bot | undefined
  onTaskClick?: (id: string) => void
  decisionAuthor?: { name: string; avatar: ReactNode }
}

function resolveProgressStart(result: AcceptanceResult, fallbackAt: number, refNow: number) {
  if (result.startedAt && result.startedAt > 0) {
    if (result.elapsedSec != null && Math.abs((refNow - result.startedAt) / 1000 - result.elapsedSec) > 5) {
      return refNow - result.elapsedSec * 1000
    }
    return result.startedAt
  }
  return result.elapsedSec != null ? refNow - result.elapsedSec * 1000 : fallbackAt
}

/** 验收中 (16 对话卡片 · 验收中): the check in progress, the step count, and 看日志. */
export function AcceptanceProgress({ m, result, task, onTaskClick }: Props) {
  const [start] = useState(() => resolveProgressStart(result, m.at, Date.now()))
  const [logOpen, setLogOpen] = useState(false)
  const step = progressText(result)
  const group = useGroupChatLayout()
  const description = result.summary || (m.headline && !m.headline.startsWith('正在验收') ? m.headline : '') || (step ? '运行验收检查' : '准备验收')
  if (!group) return (
    <div data-slot="acceptance-progress" className="flex flex-col gap-1 rounded-lg sm:flex-row sm:items-start sm:gap-2 bg-muted px-3 py-2 text-sm leading-5">
      <span className="hidden sm:block mt-1.5 size-2 shrink-0 rounded-full bg-running-ink ring-2 ring-running-ink/15" />
      <span className="min-w-0 sm:flex-1 [overflow-wrap:anywhere]">
        正在验收 <TaskChip plain id={m.taskId} task={task} onClick={onTaskClick} />
        {result.spaceName && <>（在 {result.spaceName} 上）</>} · {description}{step && <>（{step}）</>}…
      </span>
      <RunTimer start={start} className="self-end sm:self-start" />
    </div>
  )
  const round = result.reworkCount ? `第 ${result.reworkCount + 1} 轮验收` : '首轮验收'
  return (
    <>
      <RunningCard data-slot="acceptance-progress" icon={ShieldCheck} startedAt={start}
        eyebrow={<><TaskChip plain id={m.taskId} task={task} onClick={onTaskClick} /> · {round}</>}
        title={`正在验收${task?.title ? ` ${task.title}` : ''}`}
        description={<>{description}{result.spaceName && <>（在 {result.spaceName} 上）</>}</>}
        progress={{ label: result.total ? '运行验收检查' : '准备验收', done: result.total ? Math.max(0, (result.current ?? 1) - 1) : undefined, total: result.total || undefined }}
        action={result.runId && <Action variant="secondary" size="compact" className="iris-running-action" onClick={() => setLogOpen(true)}>看日志</Action>} />
      {result.runId && (
        <ModalDialog open={logOpen} onOpenChange={setLogOpen} title={`${result.runId} · 运行日志 Trace`} size="lg">
          <RunLog id={result.runId} />
        </ModalDialog>
      )}
    </>
  )
}

function businessText(value = '') {
  const text = value.trim().replace(/^(?:验收 bot 判断\s*)?C\d+\s*[:：]\s*/i, '')
  return /^(?:(?:检查\s*[:：]?\s*)?[\w./:-]+|运行\s+.+|请求\s+https?:\/\/.+|C\d+(?:；C\d+)*)$/i.test(text) ? '' : text
}

function descriptionFor(item: AcceptanceItem, criteria: Task['criteria'], report?: ResultCardMessage['acceptance']) {
  const text = businessText(item.description)
  if (text) return text

  // Older messages only recorded the mapping on the report's checks.
  const linked = item.criteria?.length ? item.criteria : report?.checks.find(c => c.id === item.id)?.criteria
  const ids = linked?.length ? linked : [item.id || 'C' + item.no]
  const descriptions = ids.map(id => criteria
    .filter(c => c.id === id).map(c => businessText(c.text)).find(Boolean))
    .filter(Boolean)
  if (descriptions.length) return descriptions.join('；')

  const name = item.description.match(/^(?:C\d+\s*[:：]\s*)?(?:检查\s*[:：]?\s*)?([\w-]+)$/i)?.[1] || item.id
  switch (name) {
    case 'go-test': return '后端各模块的行为符合测试预期'
    case 'web-lint': return '前端代码符合项目规范'
    case 'go-vet': return 'Go 代码符合静态分析规则'
    case 'web-typecheck': return '前端代码的类型定义与调用方式一致'
    case 'ship-release': return '发布流程能够正常完成'
    case 'preview-loads': return '预览页面能够正常打开'
    default: return '未提供验收标准说明'
  }
}

/** Cadora Iris 验收报告 (K 10): task and round first, the count, then each failure and what became of it. */
function AcceptanceReport({ title, taskId, round, elapsed, items, describe, outcome, outcomeTone, children }: {
  title: string
  taskId: string
  round: string
  elapsed?: string
  items: AcceptanceItem[]
  describe: (item: AcceptanceItem) => string
  outcome: string
  outcomeTone: 'success' | 'warning' | 'neutral'
  children?: ReactNode
}) {
  const failed = items.filter(item => !item.passed && item.status !== 'skip')
  const ok = items.filter(item => item.passed && item.status !== 'skip')
  const skipped = items.length - failed.length - ok.length
  return (
    <div className="grid min-w-0 gap-(--ui-space-16) [overflow-wrap:anywhere]">
      <section className="iris-report-block">
        <h3 className="font-semibold text-(--ui-ink-1)">{title}</h3>
        <p className="text-(length:--ui-text-3) text-(--ui-ink-3)">{[taskId, round, elapsed].filter(Boolean).join('　·　')}</p>
      </section>
      <p className="iris-report-block font-semibold text-(--ui-ink-1)" data-report-count>
        {ok.length} 项通过{failed.length > 0 && <>　·　{failed.length} 项{failed.every(item => item.status === 'unverified') ? '未验证' : '失败'}</>}{skipped > 0 && <>　·　{skipped} 项跳过</>}
      </p>
      {failed.map(item => (
        <section key={item.no} className="iris-report-block" data-report-failure={item.no}>
          <h4 className="font-semibold text-(--ui-ink-1)"><span className="me-(--ui-space-12)">C{item.no}</span>{describe(item)}</h4>
          {item.reason && <p className="text-(length:--ui-text-3) text-(--ui-ink-3) whitespace-pre-wrap">{item.status === 'unverified' ? `未验证：${item.reason}` : item.status === 'baseline_fail' ? `基线未通过：${item.reason}` : item.reason}</p>}
        </section>
      ))}
      <p role="status" className="iris-report-outcome" data-tone={outcomeTone}>{outcome}</p>
      {ok.length > 0 && (
        <details className="iris-report-passed">
          <summary>通过的检查 · {ok.length}</summary>
          <ol className="grid gap-(--ui-space-4) pt-(--ui-space-8)">
            {ok.map(item => <li key={item.no} className="flex gap-(--ui-space-8)"><Check aria-hidden className="mt-(--ui-space-2) size-(--ui-icon-sm) shrink-0 text-success-ink" /><span>C{item.no}　{describe(item)}</span></li>)}
          </ol>
        </details>
      )}
      {children}
    </div>
  )
}

export function StructuredAcceptanceCard({ m, result, task, lookup, onTaskClick, decisionAuthor }: Props) {
  const [reportOpen, setReportOpen] = useState(false)
  const [logDialog] = useState(() => BaseDialog.createHandle())
  const project = m.conversationId.split(':')[1]
  const fresh = useFreshReferences(project)
  const decision = useTaskAction(project)
  const repo = useProjects().data?.find(p => p.id === project)?.repo
  const items = result.items ?? []
  const passed = result.state === 'passed'
  const failures = failedItems(result).length
  const allPassed = items.every(item => item.passed && item.status !== 'skip')
  // Nothing failed but some criteria were never proved: a warning, never "passed".
  const unverified = result.unverified || unverifiedItems(result).length
  const unproved = passed && unverified > 0
  const bot = result.botId ? lookup?.(result.botId) : undefined
  const recipient = bot ? <MentionChip bot={bot} onOpenChange={fresh} /> : result.botName || result.botId
  const returned = !result.escalated && recipient
  const runId = result.runId || m.acceptance?.runId
  const report = m.acceptance?.runId === runId ? m.acceptance : undefined
  const snapshot = task?.acceptanceResult
  const listed = runId && snapshot?.runId === runId ? snapshot : undefined
  const needsMerge = !decisionAuthor && passed && !!runId && (
    !(result.mergeSha || listed?.mergeSha) ||
    !(result.targetBranch || listed?.targetBranch || task?.targetBranch) ||
    (m.acceptanceResult?.autoMerge == null && listed?.autoMerge == null)
  )
  const needsCriteria = !task?.criteria?.length && items.some(item => !businessText(item.description))
  const needsDecisionTask = !!decisionAuthor && (!task || (task.state === 'awaiting_merge' && !task.acceptanceResult))
  const taskDetail = useTask(m.taskId, needsMerge || needsCriteria || needsDecisionTask)
  const detail = taskDetail.data
  const latest = detail?.acceptanceResult
  const matching = runId && latest?.runId === runId ? latest : undefined
  const sha = result.mergeSha || matching?.mergeSha || listed?.mergeSha
  const automatic = m.acceptanceResult?.autoMerge ?? matching?.autoMerge ?? listed?.autoMerge ?? result.autoMerge
  const branch = result.targetBranch || matching?.targetBranch || listed?.targetBranch || task?.targetBranch || detail?.targetBranch || '目标分支'
  const criteria = [...(report?.criteria ?? []), ...(detail?.criteria ?? []), ...(task?.criteria ?? [])]
  const screenshots = m.evidence?.filter(e => e.kind === 'screenshot' && e.artifactId)
  const checks = (
    <ol aria-label="检查项" className="space-y-1 text-sm leading-5 [overflow-wrap:anywhere]">
      {items.map(item => {
        const skipped = item.status === 'skip'
        const unknown = item.status === 'unverified'
        const Icon = skipped ? Minus : item.passed ? Check : unknown ? CircleHelp : X
        const baseline = item.status === 'baseline_fail'
        return <li key={item.no} className="flex gap-1.5">
          <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', baseline || skipped ? 'text-muted-foreground' : item.passed ? 'text-success-ink' : unknown ? 'text-warning-ink' : 'text-destructive')} />
          <div>C{item.no}：{descriptionFor(item, criteria, report)}
            {skipped ? ' — 已跳过' : item.passed ? ' — 通过' : baseline ? ' — 基线未通过' : unknown ? <> — <span className="text-warning-ink">未验证</span></> : <> — <span className="text-destructive">未通过</span></>}
            {!item.passed && item.reason && (item.reason.length > 60 ? <ChatCardBody detail={item.reason} /> : <span className="text-muted-foreground">（{item.reason}）</span>)}
          </div>
        </li>
      })}
    </ol>
  )
  const dialogs = (
    <>
      <SideSheet open={reportOpen} onOpenChange={setReportOpen} title="验收报告" className="iris-report-sheet">
        <AcceptanceReport
          title={m.taskTitle || (detail ?? task)?.title || m.headline}
          taskId={m.taskId}
          round={result.reworkCount ? `第 ${result.reworkCount + 1} 轮验收` : '首轮验收'}
          elapsed={formatElapsed(result.elapsedSec)}
          items={items}
          describe={item => descriptionFor(item, criteria, report)}
          outcome={passed
            ? sha ? `已合并至 ${branch}` : decisionAuthor ? '等你确认合并' : automatic ? '已按项目设置提交自动合并' : '验收通过'
            : result.escalated ? '已到打回上限，等你决定' : returned ? '已退回修复' : result.summary || '验收未通过'}
          outcomeTone={passed ? 'success' : result.escalated ? 'warning' : 'neutral'}
        >
          {m.acceptance?.checks.map(c => <p key={c.id} className="text-(length:--ui-text-3) text-(--ui-ink-2)">{c.id} · {c.status} {c.summary}</p>)}
          {decisionAuthor && m.evidence?.filter(e => e.kind === 'screenshotIssue').map(e => <p key={e.label} className="text-warning-ink">{e.label}</p>)}
          {!passed && !screenshots?.length && <p className="text-(length:--ui-text-3) text-(--ui-ink-3)">本次验收未提供截图</p>}
          {screenshots?.map(e => <figure key={e.artifactId} className="grid gap-(--ui-space-4)"><figcaption className="text-(length:--ui-text-3) text-(--ui-ink-2)">{e.label}</figcaption><EvidenceImage artifactId={e.artifactId!} alt={e.label} className="w-full rounded-(--ui-radius-control) border" /></figure>)}
        </AcceptanceReport>
      </SideSheet>
      <ModalDialog
        handle={logDialog}
        title={`${result.runId} · 运行日志 Trace`}
        size="lg"
      >
        {result.runId ? <RunLog id={result.runId} /> : '暂无运行日志'}
      </ModalDialog>
    </>
  )

  if (decisionAuthor) {
    const current = [decision.data, detail, task].reduce<Task | undefined>((latest, candidate) =>
      candidate && (!latest || candidate.updatedAt > latest.updatedAt) ? candidate : latest, undefined)
    const latestRun = current?.acceptanceResult?.runId
    const superseded = !!(latestRun && runId && latestRun !== runId)
    const status = superseded ? '已有新的验收结果'
      : current?.state === 'done' ? '已合并'
      : current?.state === 'integrating' ? '正在合并'
      : current?.state === 'verifying' ? '正在重新验收'
      : current?.state === 'canceled' ? '任务已取消'
      : current?.state === 'parked' || current?.state === 'paused' ? '任务已暂停'
      : current && current.state !== 'awaiting_merge' ? '已处理'
      : undefined
    const title = m.taskTitle || current?.title || m.headline
    const approved = items.length ? items.filter(item => item.passed && item.status !== 'skip').length
      : report?.checks.filter(check => check.status === 'pass').length
    const summary = [approved === undefined ? result.summary : `${approved} 项检查通过`, '无未验证项'].filter(Boolean).join(' · ')
    const comparison = acceptanceComparison(screenshots)
    const taskChip = <TaskChip id={m.taskId} task={current ?? undefined} onClick={onTaskClick} onOpenChange={fresh} />
    const choose = (id: string) => decision.mutate({ taskId: m.taskId, action: id, acceptanceRun: runId })
    const actionError = decision.error instanceof ApiError && decision.error.code === 'ACCEPTANCE_CHANGED'
      ? '验收结果已更新，请查看当前任务'
      : '操作未完成，请重试'
    return (
      <ChatCard data-core-card="acceptance" busy={decision.isPending}>
        <ChatStatusHead {...decisionAuthor} at={m.at} label="验收通过" icon={Check} tone="success" />
        {status ? (
          <div role="status" className="flex min-w-0 items-center gap-(--ui-space-4) text-(length:--ui-text-3)">
            {taskChip}
            <span className="min-w-0 truncate" title={title}>{title}</span>
            <span className="ms-auto shrink-0">{status}</span>
          </div>
        ) : (
          <>
            <div className="flex min-w-0 items-start gap-(--ui-space-4)">
              {taskChip}
              <p className="line-clamp-2 min-w-0 font-semibold text-foreground" title={title}>{title}</p>
            </div>
            <Action variant="ghost" size="compact" className="text-start" title={summary}
              aria-label={`查看验收报告 · ${summary}`} onClick={() => setReportOpen(true)}>
              <span className="min-w-0 truncate">{summary}</span>
            </Action>
            {comparison ? (
              <div className="grid w-full max-w-(--ui-card-w-min) grid-cols-2 gap-(--ui-space-8)">
                {(['before', 'after'] as const).map(side => {
                  const image = comparison[side]
                  const label = side === 'before' ? '改动前 (Before)' : '改动后 (After)'
                  return <figure key={side} className="grid min-w-0 content-start gap-(--ui-space-4)">
                    <figcaption className="text-(length:--ui-text-3) font-medium text-foreground">{label}</figcaption>
                    {image ? <button type="button" onClick={() => setReportOpen(true)} className="overflow-hidden rounded-(--ui-radius-control) outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`查看${label}截图`}>
                      <EvidenceImage key={image.artifactId} artifactId={image.artifactId!} alt={image.label} className="aspect-video w-full object-cover object-top" />
                    </button> : <span className="text-(length:--ui-text-3) text-muted-foreground">未提供截图</span>}
                  </figure>
                })}
              </div>
            ) : <p className="text-(length:--ui-text-3) text-muted-foreground">本次验收未提供前后对比截图</p>}
            <ChatCardActions className="border-t pt-(--ui-space-8)"
              others={[
                ...(m.actions ?? []).filter(action => action.id !== 'merge').map(action => ({
                  size: 'compact' as const, children: action.label, disabled: decision.isPending, onClick: () => choose(action.id),
                })),
                ...(onTaskClick ? [{ size: 'compact' as const, children: '查看任务', onClick: () => onTaskClick(m.taskId) }] : []),
              ]}
              primary={{ size: 'compact', children: '确认并合并', busy: decision.isPending && decision.variables.action === 'merge', disabled: !current || (decision.isPending && decision.variables.action !== 'merge'), onClick: () => choose('merge') }} />
            {!current && (taskDetail.isError
              ? <p role="alert" className="text-destructive">无法获取任务状态，<Action variant="ghost" size="compact" onClick={() => void taskDetail.refetch()}>重试</Action></p>
              : <p role="status" className="text-(length:--ui-text-3) text-muted-foreground">正在读取任务状态</p>)}
            {decision.isError && <p role="alert" className="text-destructive">{actionError}</p>}
          </>
        )}
        {dialogs}
      </ChatCard>
    )
  }
  return (
    <ChatCard>
      <ChatCardText>
        <div data-slot="acceptance-card-title" className={cn('[&_button[data-task-chip]]:mx-0 [&_button[data-task-chip]]:mr-1 [&_button[data-task-chip]]:h-5 [&_button[data-task-chip]]:rounded-full [&_button[data-task-chip]]:px-2 [&_button[data-task-chip]]:font-sans [&_button[data-task-chip]]:text-xs [&_button[data-task-chip]>span]:border-0 [&_button[data-task-chip]>span]:bg-current', unproved
          ? 'text-warning-ink [&_button[data-task-chip]]:bg-warning/10 [&_button[data-task-chip]]:text-warning-ink'
          : passed
          ? 'text-success-ink [&_button[data-task-chip]]:bg-(--pill-success-bg) [&_button[data-task-chip]]:text-(--pill-success-fg)'
          : 'text-destructive [&_button[data-task-chip]]:bg-destructive/10 [&_button[data-task-chip]]:text-destructive')}>
          <ChatCardTitle>
            <TaskChip id={m.taskId} task={detail ?? task} onClick={onTaskClick} onOpenChange={fresh} />{' '}
            {unproved ? (
              <>
                <span className="inline-block">验收没有发现问题 ·</span>{' '}
                <span className="inline-block">{unverified} 条验收标准未验证，等你确认</span>
              </>
            ) : passed ? (
              <>
                <span className="inline-block">自动验收通过{allPassed && ' ·'}</span>
                {allPassed && <>{' '}<span className="inline-block">{items.length} 项检查全部通过</span></>}
              </>
            ) : (
              <>
                <span className="inline-block">验收未通过{failures > 0 ? ' ·' : returned ? '，' : ''}</span>
                {(failures > 0 || returned) && (
                  <>
                    {failures > 0 && ' '}
                    <span className="inline-block">
                      {failures > 0 && <>{failures} 项未通过</>}
                      {returned && <>{failures > 0 && '，'}已退回至 {recipient}</>}
                    </span>
                  </>
                )}
              </>
            )}
          </ChatCardTitle>
        </div>
        {checks}
        {m.evidence?.filter(e => e.kind === 'screenshotIssue').map(e => <p key={e.label} className="text-sm text-warning-ink [overflow-wrap:anywhere]">{e.label}</p>)}
        {m.detail && <ChatCardBody detail={m.detail} />}
      </ChatCardText>
      <ChatCardInset>
        <div className="flex min-w-0 items-start gap-1.5 leading-5 text-muted-foreground">
          <CornerDownRight className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {passed && sha ? <>{automatic ? '已按项目设置自动合并至' : '已合并至'}{' '}{branch}<span className="inline-block">（sha <span title={`已合并至 ${branch} · ${sha}`}><RepoLink href={commitHref(repo, sha)} label={sha}>{sha.slice(0, 7)}</RepoLink></span>）</span></>
              : passed && !unproved && automatic ? '已按项目设置提交自动合并'
              : !passed && returned ? <>已自动退回至 {recipient} 重新修复{!!result.reworkCount && <>（第 {result.reworkCount} 次打回）</>}</>
              : result.escalated ? '已到打回上限，等你决定' : m.headline}
          </span>
        </div>
        <ChatCardActions others={[
          { onClick: () => setReportOpen(true), children: passed ? '查看完整验收报告' : '查看截图对比' },
          { render: <DialogTrigger handle={logDialog} />, children: passed ? '运行日志 Trace' : '查看运行日志' },
          ...(onTaskClick ? [{
            variant: 'ghost' as const,
            iconOnly: true as const,
            'aria-label': `查看 ${m.taskId} 任务详情`,
            onClick: () => onTaskClick(m.taskId),
            children: <ChevronRight aria-hidden />,
          }] : []),
        ]} />
        {dialogs}
      </ChatCardInset>
    </ChatCard>
  )
}
