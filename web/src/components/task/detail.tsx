import { hasValue } from '@/lib/task-detail'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot as BotIcon, Check, Paperclip, ChevronRight } from 'lucide-react'
import { InlineMarkdown } from '@/components/chat/markdown'
import { Pill, useTimeAgo } from '@/components/common'
import { Tokens } from '@/components/quota'
import { Skeleton } from '@/components/ui/skeleton'
import { formatPushTime, getTaskPushInfo } from '@/lib/push-status'
import { useTaskUsage } from '@/lib/queries'
import type { Bot, CheckResult, Criterion, Task, TaskUsage } from '@/lib/types'
import { cn, formatCost } from '@/lib/utils'
import { botLabel } from './index'

// The task endpoint also returns the dispatch brief and affected paths (model.Task).
export type DetailTask = Task & { brief?: string; areas?: string[]; components?: string[] }

export function DetailCard({ title, action, children, muted }: {
  title: string
  action?: ReactNode
  children: ReactNode
  muted?: boolean
}) {
  return (
    <section className="min-w-0 space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </header>
      <div className={cn('space-y-3 rounded-2xl border border-border/60 p-4', muted ? 'bg-muted/40' : 'bg-card')}>
        {children}
      </div>
    </section>
  )
}

function criterionStatus(c: Criterion, checks: CheckResult[]) {
  if (c.status === 'pass') return 'pass'
  if (c.status === 'skip') return 'pending'
  const results = checks.filter(check => check.criteria?.includes(c.id))
  if ([c.status, ...results.map(r => r.status)].some(value => value === 'fail' || value === 'error' || value === 'baseline_fail')) return 'fail'
  if (results.length && results.every(r => r.status === 'pass')) return 'pass'
  return 'pending'
}

export function Acceptance({ criteria, checks = [] }: { criteria: Criterion[]; checks?: CheckResult[] }) {
  const { t } = useTranslation()
  return (
    <DetailCard title={`验收标准 (${criteria.length})`}>
      {criteria.length ? (
        <ul className="space-y-3">
          {criteria.map((c, i) => {
            const id = c.id || `C${i + 1}`
            const status = criterionStatus(c, checks)
            return (
              <li key={id} className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-1.5 leading-6">
                <strong className="font-semibold tabular-nums">{id}</strong>
                <div><InlineMarkdown text={c.text} />{' '}
                  <span className={cn('ml-1 inline-flex items-center gap-1 align-middle text-[13px] whitespace-nowrap', status === 'pass' ? 'text-success' : status === 'fail' ? 'text-destructive' : 'text-muted-foreground')}>
                    {status === 'pass' ? <><Check className="size-4" />验收通过</> : status === 'fail' ? '未通过' : '待验证'}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      ) : <p className="text-muted-foreground">{t('task.noCriteria')}</p>}
    </DetailCard>
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid items-baseline gap-x-3 gap-y-0.5 [&_dt]:mt-1 @[280px]:[&_dt]:mt-0 @[280px]:gap-y-2 @[280px]:grid-cols-[88px_minmax(0,1fr)]">
      {rows.filter(([, value]) => !!value).map(([label, value]) => (
        <div className="contents" key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="m-0 min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function PushTime({ at }: { at: number }) {
  const ago = useTimeAgo()
  return (
    <time
      data-task-pushed-at
      dateTime={new Date(at).toISOString()}
      title={new Date(at).toLocaleString('zh-CN')}
      className="tabular-nums"
    >
      {formatPushTime(at, ago)}
    </time>
  )
}

export function TaskAside({ task, bot, merged, repo, environment }: {
  task: DetailTask
  bot?: Bot & { skills?: string[] }
  merged: boolean
  repo?: string
  environment?: string
}) {
  const { t } = useTranslation()
  const push = getTaskPushInfo(task)
  const repoName = hasValue(repo) ? repo.replace(/\/$/, '').split('/').pop()?.replace(/\.git$/, '') : undefined
  const target = hasValue(task.targetBranch) ? task.targetBranch : undefined
  const skills = bot?.skills?.filter(hasValue)
  const rows: [string, ReactNode][] = [
    [repoName && target ? '仓库 / 目标' : repoName ? '仓库' : '目标分支', [repoName, target].filter(Boolean).join(' → ')],
    ['任务分支', hasValue(push.branch) && <span data-task-branch-detail className="select-text">{push.branch}{merged && '（已合并）'}</span>],
    ['运行环境', hasValue(environment) && environment],
    [t('task.push.status'), push.status === 'unpushed'
      ? <Pill data-push-status="unpushed" tone="warning">{t('task.push.unpushed')}</Pill>
      : push.status === 'pushed' && <span data-push-status="pushed">{t('task.push.pushed')}</span>],
    [t('task.push.commit'), hasValue(push.shortCommit) && <code data-task-commit title={push.commitSha ?? undefined} className="font-mono select-text">{push.shortCommit}</code>],
    [t('task.push.pushedAt'), push.pushedAt !== null && <PushTime at={push.pushedAt} />],
  ]
  return (
    <>
      <DetailCard title={bot ? '执行智能体 & 资源消耗' : '资源消耗'}>
        {bot && (
          <div className="space-y-2">
            <div className="flex items-start gap-1.5 text-[13px]">
              <BotIcon className="mt-0.5 size-4 shrink-0 text-primary" />
              <p><span className="font-medium">{botLabel(bot)}</span>
                <span className="text-muted-foreground"> · {[t(`role.${bot.role}`), task.engineKey === 'api' ? 'API 引擎' : bot.engine, task.botPinned == null ? null : task.botPinned ? '指定 bot' : '自动分配'].filter(hasValue).join(' · ')}</span>
              </p>
            </div>
            {!!skills?.length && <p className="text-muted-foreground">技能　{skills.join('、')}</p>}
          </div>
        )}
        <UsageCard taskId={task.id} />
      </DetailCard>
      {(rows.some(([, value]) => value) || hasValue(task.brief)) && (
        <DetailCard title={hasValue(task.brief) ? '代码上下文 & 附件' : '代码上下文'}>
          <div className="@container"><Facts rows={rows} /></div>
          {hasValue(task.brief) && (
            <details className="group">
              <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg bg-muted/60 px-2 hover:bg-muted focus-visible:ring-2 pointer-fine:min-h-8">
                <Paperclip className="size-4" />派工说明 · {task.id}<ChevronRight className="size-4 group-open:rotate-90" />
              </summary>
              <p className="mt-2 text-muted-foreground"><InlineMarkdown text={task.brief} /></p>
            </details>
          )}
        </DetailCard>
      )}
    </>
  )
}

/** What the task's model runs took (its sub-tasks' too, for a parent): tokens, and what they would cost at
 * API prices, so tasks can be compared. Subscription windows are shared by every task on the account and
 * cannot be split per task. */
function UsageCard({ taskId }: { taskId: string }) {
  const usage = useTaskUsage(taskId)
  return (
    <div>
      {usage.isPending ? <Skeleton className="h-16 w-full rounded-lg" />
        : usage.isError ? <p className="text-muted-foreground">用量没读出来，稍后再看</p>
          : <UsageFacts usage={usage.data} />}
    </div>
  )
}

function UsageFacts({ usage: u }: { usage: TaskUsage }) {
  if (u.runs === 0) return <p className="text-muted-foreground">还没有调用模型的运行</p>
  const known = u.runs - u.unknownRuns > 0
  return (
    <div data-task-usage className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] tabular-nums [&_dt]:text-xs [&_dt]:text-muted-foreground">
        <div><dt>折合费用</dt><dd>{known && u.cost > 0 ? formatCost(u.cost) : '未计费'}</dd></div>
        {known && <>
          <div><dt>输入 Token</dt><dd><Tokens n={u.input} />{u.cached > 0 && <span className="inline-block text-xs text-muted-foreground">（缓存读 <Tokens n={u.cached} />）</span>}</dd></div>
          <div><dt>输出 Token</dt><dd><Tokens n={u.output} /> token</dd></div>
        </>}
        <div><dt>运行次数</dt><dd>{u.runs} 次{u.unknownRuns > 0 && ` · ${u.unknownRuns} 次未报用量`}{!!u.subtasks && ` · 含 ${u.subtasks} 个子任务`}</dd></div>
      </dl>
      {u.cost > 0 && <p className="text-xs text-muted-foreground">{u.estimated ? '部分费用按价格表估算' : '费用按模型用量折算'}{u.unpriced ? `，另有 ${u.unpriced} 次未计费` : ''}</p>}
    </div>
  )
}
