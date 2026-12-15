import type { ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Pill, TimeAgo } from '@/components/common'
import type { Author, Bot } from '@/lib/types'
import { cn } from '@/lib/utils'
import { formatBeijingTime, formatChatStatusText } from '@/lib/wait-reason'
import { readableBytes, readableSpace, type GroupStatusUpdate } from './group-message'
import { InlineMarkdown } from './markdown'
import { standaloneTask } from './references'
import { chatCardMaxWidth } from './card'

const taskPattern = new RegExp(standaloneTask)
const taskPatterns = new RegExp(standaloneTask, 'g')
const disclosure = 'cursor-pointer list-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden'
const taskPill = '[&_[data-task-chip]]:rounded-full [&_[data-task-chip]]:border [&_[data-task-chip]]:border-border [&_[data-task-chip]]:bg-accent'

function statusContent(update: GroupStatusUpdate) {
  const [firstLine, ...rest] = update.text.trim().split(/\r?\n/)
  const gitOutput = firstLine.search(/\bgit(?:\s+[\w-]+)*:\s*exit status \d+\b/i)
  const description = gitOutput < 0 ? firstLine : firstLine.slice(0, gitOutput).replace(/[：:\s]+$/, '')
  const inlineOutput = [gitOutput >= 0 ? firstLine.slice(gitOutput) : '', rest.join('\n').trim()].filter(Boolean).join('\n')
  const raw = [inlineOutput, typeof update.detail === 'string' && update.detail.trim()].filter(Boolean).join('\n\n')
  const suppliedSummary = typeof update.statusSummary === 'string' ? update.statusSummary.trim() : ''
  const summary = neutralStatus(suppliedSummary === '状态更新' ? '' : suppliedSummary).replace(/^(清理.*? )(\d+)\s*字节$/, (_, label, bytes) =>
    label + readableBytes(bytes))
  const text = formatChatStatusText(readableSpace(neutralStatus(description))) || summary || '状态更新'
  const taskId = update.taskId || taskPattern.exec(text)?.[0]
  const [firstSentence] = text.split(/[。！？：]|:\s/, 1)
  return { text, taskId, summary: summary || firstSentence || text, raw }
}

function neutralStatus(text: string) {
  return text
    .replace(/这次没合并成功[，,]\s*我再试一次/g, '本次合并未成功，将自动重试')
    .replace(/个任务我都合并完了/g, '个任务均已合并')
    .replace(/^((?:T-\d+\s*[：:]?\s*)?)我把 (T-\d+) 合并到 (\S+?) 了/, '$1$2 已成功合并到 $3')
    .replace(/^((?:T-\d+\s*[：:]?\s*)?)我?清理了/, '$1已清理')
    .replace(/^((?:T-\d+\s*[：:]?\s*)?)我/, '$1')
    .replace(/([，。！？；]\s*)我/g, '$1')
}

function StatusOutput({ raw, releaseFollow }: { raw: string; releaseFollow: () => void }) {
  if (!raw) return null
  const git = /\bgit\b|^\s*! \[rejected\]/m.test(raw)
  const exit = raw.match(/\bexit status \d+\b/i)?.[0]
  return (
    <details className="group/output min-w-0">
      <summary onClick={releaseFollow} className={cn(disclosure, 'flex min-h-8 w-fit max-w-full items-center gap-1 rounded-md pe-2 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11')}>
        <ChevronDown className="size-3.5 shrink-0 -rotate-90 motion-safe:transition-transform group-open/output:rotate-0 rtl:rotate-90" aria-hidden />
        <span className="[overflow-wrap:anywhere]">{git ? '查看 git 原始输出' : '查看原始输出'}{exit && `（${exit}）`}</span>
      </summary>
      <pre className="mb-1 rounded-lg bg-muted p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><code>{raw}</code></pre>
    </details>
  )
}

type StatusUpdateProps = {
  lookup: (author: string) => Bot | undefined
  avatar: (author: Author, bot: Bot | undefined, size: number) => ReactNode
  releaseFollow: () => void
}

function authorName(author: Author, bot?: Bot) {
  return bot?.name ?? (author === 'system' ? '系统' : author === 'pm' ? 'PM Bot' : author.replace(/^bot:/, ''))
}

function VisibleStatus({ update, showHead, lookup, avatar, releaseFollow }: StatusUpdateProps & { update: GroupStatusUpdate; showHead: boolean }) {
  const { text, taskId, raw } = statusContent(update)
  const anomaly = update.level === 'abnormal'
  const bot = lookup(update.author)
  const time = Number.isFinite(new Date(update.at).getTime())
  const description = taskId && !text.match(taskPatterns)?.includes(taskId) ? `${taskId} ${text}` : text
  return (
    <div data-message-id={update.id} data-status-level={update.level} className="flex min-w-0 items-start gap-2.5">
      <div className="w-8 shrink-0">{showHead && avatar(update.author, bot, 30)}</div>
      <div className={cn('min-w-0 flex-1', chatCardMaxWidth)}>
        {showHead && (
          <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-sm font-semibold [overflow-wrap:anywhere]">{authorName(update.author, bot)}</span>
            {(update.author === 'pm' || bot?.role === 'pm') && <Pill tone="neutral" className="h-5">需求统筹</Pill>}
          </div>
        )}
        <div className={cn('rounded-xl border px-3 py-2', anomaly ? 'border-warning/25 bg-warning/8' : 'border-success/25 bg-success/8')}>
          <div className="flex items-start gap-2">
            {anomaly
              ? <span className="mt-[0.55rem] size-2 shrink-0 rounded-full bg-warning" aria-hidden />
              : <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
            <p className={cn('min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]', taskPill)}>
              <span className="sr-only">{anomaly ? '异常：' : '里程碑：'}</span>
              <InlineMarkdown text={description} />
              {time && <span className="ms-2 inline-block whitespace-nowrap text-muted-foreground"><span aria-hidden>· </span><TimeAgo at={update.at} /></span>}
            </p>
          </div>
          {raw && <div className="ms-6"><StatusOutput raw={raw} releaseFollow={releaseFollow} /></div>}
        </div>
      </div>
    </div>
  )
}

function ProcessTimeline({ updates, lookup, avatar, releaseFollow }: StatusUpdateProps & { updates: GroupStatusUpdate[] }) {
  const rows = updates.map(update => ({ update, ...statusContent(update) }))
  return (
    <details className={cn('group/process ms-[42px] min-w-0', chatCardMaxWidth)} data-status-process>
      <summary onClick={releaseFollow} className={cn(disclosure, 'flex min-h-8 items-center gap-2 rounded-full border bg-muted px-3 py-1.5 text-start text-sm leading-snug hover:bg-accent [@media(pointer:coarse)]:min-h-11')}>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="font-medium tabular-nums group-open/process:hidden">已折叠 {rows.length} 条过程：</span>
          <span className="hidden font-medium tabular-nums group-open/process:inline">收起 {rows.length} 条过程：</span>
          {' '}{rows.map(row => row.summary).join(' · ')}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open/process:rotate-180" aria-hidden />
      </summary>
      <ol aria-label="过程时间轴" className="relative mt-2 space-y-2 rounded-xl border bg-card p-2.5 sm:p-3">
        {rows.map(({ update, text, taskId, raw }) => {
          const bot = lookup(update.author)
          const at = new Date(update.at)
          const sentence = text.match(/^[^。！？]+[。！？]?/)?.[0] ?? text
          const needsTask = taskId && !sentence.match(taskPatterns)?.includes(taskId)
          return (
            <li key={update.id} data-message-id={update.id} className="relative grid grid-cols-[20px_8px_auto_minmax(0,1fr)] items-start gap-x-2">
              <div title={authorName(update.author, bot)}>
                {avatar(update.author, bot, 20)}
                {!bot && <span className="sr-only">{authorName(update.author)}</span>}
              </div>
              <span aria-hidden className="mt-2 size-1.5 justify-self-center rounded-full bg-muted-foreground/60" />
              <span aria-hidden className="absolute start-[31px] top-4 -bottom-2 w-px bg-border [li:last-child>&]:hidden" />
              <time dateTime={Number.isFinite(at.getTime()) ? at.toISOString() : undefined} className="col-start-3 row-start-1 text-xs leading-[1.4rem] whitespace-nowrap text-muted-foreground tabular-nums">
                {Number.isFinite(at.getTime()) ? formatBeijingTime(update.at) : '时间未知'}
              </time>
              <div className={cn('col-start-4 row-start-1 min-w-0 text-sm leading-[1.4rem] [overflow-wrap:anywhere]', taskPill)}>
                {needsTask && <><InlineMarkdown text={taskId} />{' '}</>}
                <InlineMarkdown text={sentence} />
                <StatusOutput raw={[text.slice(sentence.length).trim(), raw].filter(Boolean).join('\n')} releaseFollow={releaseFollow} />
              </div>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function isKeyStatus(update: GroupStatusUpdate) {
  return update.level === 'milestone' || update.level === 'abnormal'
}

export function GroupStatusUpdates({ updates, ...props }: StatusUpdateProps & { updates: GroupStatusUpdate[] }) {
  const rows: ReactNode[] = []
  let previousVisible: GroupStatusUpdate | undefined
  for (let index = 0; index < updates.length;) {
    const update = updates[index]
    if (isKeyStatus(update)) {
      const bot = props.lookup(update.author)
      const sameAuthor = previousVisible && (previousVisible.author === update.author || (bot && bot === props.lookup(previousVisible.author)))
      rows.push(<VisibleStatus key={update.id} update={update} showHead={!sameAuthor} {...props} />)
      previousVisible = update
      index++
    } else {
      let end = index + 1
      while (end < updates.length && !isKeyStatus(updates[end])) end++
      rows.push(<ProcessTimeline key={update.id} updates={updates.slice(index, end)} {...props} />)
      index = end
    }
  }
  return <div className="space-y-2" data-group-status-updates>{rows}</div>
}
