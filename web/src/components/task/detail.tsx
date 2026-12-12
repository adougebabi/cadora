import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot as BotIcon, Check, FileText, ImageIcon } from 'lucide-react'
import { InlineMarkdown } from '@/components/chat/markdown'
import { MemberAvatar } from '@/components/bot/avatar'
import { Pill, useTimeAgo } from '@/components/common'
import { formatPushTime, getTaskPushInfo } from '@/lib/push-status'
import { checkTone } from '@/lib/status'
import { api } from '@/lib/backend'
import type { Bot, Criterion, PrototypeInfo, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { botLabel } from './index'

// The task endpoint also returns the dispatch brief and affected paths (model.Task).
export type DetailTask = Task & { brief?: string; areas?: string[]; components?: string[] }

export function DetailCard({ title, english, action, children }: {
  title: string
  english: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-3.5 @4xl:p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}<span className="hidden @5xl:inline"> ({english})</span></h2>
        {action}
      </header>
      {children}
    </section>
  )
}

export function Acceptance({ criteria }: { criteria: Criterion[] }) {
  const { t } = useTranslation()
  return (
    <DetailCard title="验收标准" english="Acceptance Criteria" action={
      <Pill tone="neutral">{criteria.length} 条标准 · 自动生成</Pill>
    }>
      {criteria.length ? (
        <ul className="space-y-3">
          {criteria.map((c, i) => {
            const id = c.id || `C${i + 1}`
            const passed = c.status === 'pass'
            return (
              <li key={id} className="flex items-start gap-0 @2xl:gap-2">
                <span className="relative -my-2.5 -ml-[11px] inline-flex size-11 shrink-0 items-center justify-center @2xl:m-0 @2xl:mt-1 @2xl:size-4">
                  <input
                    type="checkbox"
                    aria-label={id}
                    checked={passed}
                    disabled
                    className="peer size-4 shrink-0 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 @max-2xl:size-11 @max-2xl:appearance-none @max-2xl:rounded-md @max-2xl:bg-transparent"
                  />
                  <span
                    aria-hidden
                    className={cn(
                      'pointer-events-none absolute flex size-[22px] items-center justify-center rounded-[5px] border-[1.5px] peer-disabled:opacity-75 @2xl:hidden',
                      passed
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-input bg-card',
                    )}
                  >
                    {passed && <Check className="size-3.5" strokeWidth={2.5} />}
                  </span>
                </span>
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 @2xl:contents">
                  <span className="min-w-0 flex-1 leading-6"><strong className="font-semibold">{id}</strong> <InlineMarkdown text={c.text || '—'} /></span>
                  <Pill tone={c.status ? checkTone[c.status] : 'warning'}>
                    {c.status ? t(`check.${c.status}`) : '待验证'}
                  </Pill>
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
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2">
      {rows.map(([label, value]) => (
        <div className="contents" key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="m-0 min-w-0">{value || '—'}</dd>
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

export function TaskAside({ task, bot, config, repo, environment, screenshots }: {
  task: DetailTask
  bot?: Bot & { skills?: string[] }
  config: string
  repo?: string
  environment?: string
  screenshots?: PrototypeInfo['screenshots']
}) {
  const { t } = useTranslation()
  const images = screenshots?.filter(s => s.artifactId)
  const push = getTaskPushInfo(task)
  const pushStatusNode = push.status === 'unpushed' ? (
    <Pill data-push-status="unpushed" tone="warning">{t('task.push.unpushed')}</Pill>
  ) : push.status === 'pushed' ? (
    <span data-push-status="pushed" className="inline-flex items-center gap-1">
      <Check className="size-3.5 shrink-0 text-success" aria-hidden />
      {t('task.push.pushed')}
    </span>
  ) : (
    <span data-push-status="unknown" className="text-muted-foreground">{t('task.push.unknown')}</span>
  )
  const commitNode = push.shortCommit ? (
    <code data-task-commit title={push.commitSha ?? undefined} className="font-mono tabular-nums select-text">
      {push.shortCommit}
    </code>
  ) : (
    <span data-task-commit className="text-muted-foreground">{t('task.push.unknown')}</span>
  )
  const pushedAtNode = push.pushedAt !== null ? (
    <PushTime at={push.pushedAt} />
  ) : (
    <span data-task-pushed-at className="text-muted-foreground">{t('task.push.unknown')}</span>
  )
  return (
    <aside className="min-w-0 space-y-4">
      <DetailCard title="执行智能体" english="Agent">
        <div className="flex items-center gap-3">
          {bot && !bot.deleted ? <MemberAvatar bot={bot} size={40} /> : <BotIcon className="size-10 shrink-0 rounded-full bg-muted p-2 text-muted-foreground" />}
          <div className="min-w-0">
            <p className="font-semibold">{bot ? botLabel(bot) : '—'}</p>
            <p className="text-[13px] text-muted-foreground">{bot ? t(`role.${bot.role}`) : '—'} · {bot?.engine || '—'}</p>
          </div>
        </div>
        <Facts rows={[
          ['技能', bot?.skills?.length ? (
            <div className="flex flex-wrap gap-1">
              {bot.skills.map(skill => <Pill key={skill} tone="neutral" className="h-auto max-w-full py-1">{skill}</Pill>)}
            </div>
          ) : '—'],
          ['Bot 配置', config],
        ]} />
      </DetailCard>
      <DetailCard title="代码上下文" english="Code Context">
        <Facts rows={[
          ['仓库', repo && <span title={repo}>{repo.replace(/\/$/, '').split('/').pop()?.replace(/\.git$/, '')}</span>],
          ['目标', task.targetBranch && <span className="font-mono select-text">{task.targetBranch}</span>],
          ['分支', push.branch && <span data-task-branch-detail className="font-mono select-text [overflow-wrap:anywhere]">{push.branch}</span>],
          [t('task.push.status'), pushStatusNode],
          [t('task.push.commit'), commitNode],
          [t('task.push.pushedAt'), pushedAtNode],
          ['环境', environment],
        ]} />
      </DetailCard>
      <DetailCard title="参考附件" english="Attachments">
        {task.brief && (
          <details>
            <summary className="min-h-11 cursor-pointer rounded-md py-2.5 hover:bg-muted focus-visible:ring-2">
              <FileText className="mr-1 inline size-4" />派工说明 · {task.id}
            </summary>
            <p className="text-muted-foreground"><InlineMarkdown text={task.brief} /></p>
          </details>
        )}
        {images?.map(s => (
          <a key={s.artifactId} href={api.artifactUrl(s.artifactId!)} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-2 rounded-md text-primary underline underline-offset-2 hover:bg-muted focus-visible:ring-2 [overflow-wrap:anywhere]">
            <ImageIcon className="size-4 shrink-0" />{s.name || '参考图片'} · {s.viewport}px
          </a>
        ))}
        {!task.brief && !images?.length && <p className="text-muted-foreground">暂无参考附件</p>}
      </DetailCard>
    </aside>
  )
}
