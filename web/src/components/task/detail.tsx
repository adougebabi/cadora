import { MemberAvatar } from '../bot/avatar'
import { criterionStatus, hasValue } from '@/lib/task-detail'
import { createContext, useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Paperclip, ChevronRight } from 'lucide-react'
import { InlineMarkdown } from '@/components/chat/markdown'
import { useTimeAgo } from '@/components/common'
import { Badge, Card, ListRow } from '@/components/patterns'
import { Tokens } from '@/components/quota'
import { Skeleton } from '@/components/ui/skeleton'
import { formatPushTime, getTaskPushInfo } from '@/lib/push-status'
import { useTaskUsage } from '@/lib/queries'
import type { Bot, Criterion, Task, TaskUsage } from '@/lib/types'
import { cn, formatCost } from '@/lib/utils'
import { botLabel } from './index'

// The task endpoint also returns the dispatch brief and affected paths (model.Task).
export type DetailTask = Task & { brief?: string; areas?: string[]; components?: string[] }

// Inside the work record (one card already), detail blocks are sections of it, not cards in a card.
const FlatSections = createContext(false)

export function RecordSections({ children }: { children: ReactNode }) {
  return <FlatSections.Provider value>{children}</FlatSections.Provider>
}

export function DetailCard({ title, children, width }: {
  title: string
  children: ReactNode
  width?: 'standard' | 'wide'
}) {
  if (useContext(FlatSections)) return <RecordSection title={title}>{children}</RecordSection>
  return (
    <Card as="section" width={width} heading={<span role="heading" aria-level={2}>{title}</span>}>
      {children}
    </Card>
  )
}

export function Acceptance({ criteria }: { criteria: Criterion[] }) {
  // Keep original positions for checks that refer to an implicit C-number.
  criteria = criteria.map((c, i) => hasValue(c.id) ? c : { ...c, id: `C${i + 1}` })
    .filter(c => hasValue(c.text))
  if (!criteria.length) return null
  return (
    <DetailCard title={`验收标准 (${criteria.length})`}>
      <ul className="space-y-3">
        {criteria.map(c => {
          const status = criterionStatus(c)
          return (
            <ListRow as="li" key={c.id} leading={<strong className="font-semibold tabular-nums">{c.id}</strong>}>
              <div className="min-w-0 flex-1"><InlineMarkdown text={c.text} />{' '}
                <span className={cn('ml-1 inline-flex items-center gap-1 align-middle text-[13px] whitespace-nowrap', status === 'pass' ? 'text-success-ink' : status === 'fail' ? 'text-destructive' : 'text-muted-foreground')}>
                  {status === 'pass' ? <><Check className="size-4" />验收通过</> : status === 'fail' ? '未通过' : '待验证'}
                </span>
              </div>
            </ListRow>
          )
        })}
      </ul>
    </DetailCard>
  )
}

function RecordSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-detail-section className="grid min-w-0 content-start gap-(--ui-space-12)">
      <h2 className="text-(length:--ui-text-card) leading-normal font-semibold text-foreground">{title}</h2>
      {children}
    </section>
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
  const repoBase = hasValue(repo) ? repo.trim().replace(/\/$/, '').split('/').pop()?.replace(/\.git$/, '') : undefined
  const repoName = hasValue(repoBase) ? repoBase : undefined
  const target = hasValue(task.targetBranch) ? task.targetBranch : undefined
  const agent = hasValue(bot?.name) ? bot : undefined
  const metadata = agent ? [
    hasValue(agent.role) ? t(`role.${agent.role}`) : null,
    task.engineKey === 'api' ? task.instanceName ?? '未知实例' : agent.engine,
    task.botPinned == null ? null : task.botPinned ? '指定 bot' : '自动分配',
  ].filter(hasValue).join(' · ') : ''
  const skills = bot?.skills?.filter(hasValue)
  const rows: [string, ReactNode][] = [
    [repoName && target ? '仓库 / 目标' : repoName ? '仓库' : '目标分支', [repoName, target].filter(Boolean).join(' → ')],
    ['任务分支', hasValue(push.branch) && <span data-task-branch-detail className="select-text">{push.branch}{merged && '（已合并）'}</span>],
    ['运行环境', hasValue(environment) && environment],
    [t('task.push.status'), push.status === 'unpushed'
      ? <Badge data-push-status="unpushed" tone="warning">{t('task.push.unpushed')}</Badge>
      : push.status === 'pushed' && <span data-push-status="pushed">{t('task.push.pushed')}</span>],
    [t('task.push.commit'), push.shortCommit && /^[0-9a-f]+$/i.test(push.commitSha ?? '') && <code data-task-commit title={push.commitSha ?? undefined} className="font-mono select-text">{merged ? push.commitSha?.slice(0, 8) : push.shortCommit}</code>],
    [t('task.push.pushedAt'), push.pushedAt !== null ? <PushTime at={push.pushedAt} /> : merged && push.status === 'pushed' && '未记录'],
  ]
  return (
    <>
      <DetailCard title={agent ? '执行智能体 & 资源消耗' : '资源消耗'}>
        {agent && (
          <div className="space-y-2">
            <div className="flex items-start gap-1.5 text-[13px]">
              <MemberAvatar bot={agent} completed={task.state === 'done'} size={24} />
              <p><span className="font-medium">{botLabel(agent)}</span>
                {metadata && <span className="text-muted-foreground"> · {metadata}</span>}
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
      {usage.isPending ? <Skeleton className="w-full rounded-lg" />
        : usage.isError ? <p className="text-muted-foreground">用量没读出来，稍后再看</p>
          : <UsageFacts usage={usage.data} />}
    </div>
  )
}

function UsageFacts({ usage: u }: { usage: TaskUsage }) {
  if (u.runs === 0) return <p className="text-muted-foreground">还没有调用模型的运行</p>
  const known = u.runs > u.unknownRuns
  const priced = u.runs - u.unknownRuns > (u.unpriced ?? 0) && u.cost > 0
  return (
    <div data-task-usage className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] tabular-nums [&_dt]:text-xs [&_dt]:text-muted-foreground">
        <div><dt>折合费用</dt><dd>{priced ? formatCost(u.cost) : '未计费'}</dd></div>
        {known && <>
          <div><dt>输入 Token</dt><dd><Tokens n={u.input} />{u.cached > 0 && <span className="inline-block text-xs text-muted-foreground">（缓存读 <Tokens n={u.cached} />）</span>}</dd></div>
          <div><dt>输出 Token</dt><dd><Tokens n={u.output} /> token</dd></div>
        </>}
        <div><dt>运行次数</dt><dd>{u.runs} 次{u.unknownRuns > 0 && ` · ${u.unknownRuns} 次未报用量`}{!!u.subtasks && ` · 含 ${u.subtasks} 个子任务`}</dd></div>
      </dl>
      {priced && <p className="text-xs text-muted-foreground">{u.estimated ? '部分费用按价格表估算' : '费用按模型用量折算'}{u.unpriced ? `，另有 ${u.unpriced} 次未计费` : ''}</p>}
    </div>
  )
}
