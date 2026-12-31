import { groupRecords, pmReadingMode } from '@/components/chat/presentation'
import { Processes } from './summaries'
import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react'
import { Pill, TimeAgo } from '@/components/common'
import type { Author, Bot, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { anomalyCardText, anomalyConflictCount } from '@/lib/chat-anomaly'
import { useMe, useProjects } from '@/lib/queries'
import { commitHref, compareHref } from '@/lib/repo-links'
import { formatBeijingFullDateTime, formatBeijingTime, formatChatStatusText } from '@/lib/wait-reason'
import { readableBytes, readableSpace, type GroupStatusUpdate } from './group-message'
import { InlineMarkdown } from './markdown'
import { standaloneTask } from './references'
import { ChatCard, ChatCardActions, ChatStatusHead, cardRowClass } from './card'
import { ModalDialog } from '@/components/patterns'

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
  return { text, description, taskId, summary: summary || firstSentence || text, raw }
}

function neutralStatus(text: string) {
  return text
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
      <pre className="mb-1 font-mono text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]"><code>{raw}</code></pre>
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

function AnomalyAlert({ update, lookup, avatar, releaseFollow }: StatusUpdateProps & { update: GroupStatusUpdate }) {
  const user = useMe().data?.user
  const key = JSON.stringify(['cadora:anomaly', user, update.conversationId, update.id])
  const [acknowledgment, setAcknowledgment] = useState('')
  let acknowledged = acknowledgment === key
  try {
    acknowledged ||= sessionStorage.getItem(key) === '1'
  } catch { /* Storage can be unavailable. */ }
  const acknowledge = () => {
    releaseFollow()
    setAcknowledgment(key)
    try {
      sessionStorage.setItem(key, '1')
    } catch { /* Keep the acknowledgment in the mounted card. */ }
  }
  const [detailsOpen, setDetailsOpen] = useState(false)
  const { text, summary, taskId, raw } = statusContent(update)
  const project = update.conversationId.split(':')[1]
  const repo = useProjects().data?.find(p => p.id === project)?.repo
  const inlineAlert = pmReadingMode === 'full' && update.conversationId.startsWith('pm:')
  const anomaly = update.anomaly
  const title = anomalyCardText(anomaly?.title || text) || '状态异常'
  const suppliedSummary = anomalyCardText(anomaly?.summary || summary)
  const summaryText = suppliedSummary && suppliedSummary !== title ? suppliedSummary : ''
  const description = taskId && !title.match(taskPatterns)?.includes(taskId) ? `${title} · ${taskId}` : title
  const bot = lookup(update.author)
  const name = authorName(update.author, bot)
  const conflicts = Object.entries(anomaly?.conflicts ?? {})
  const conflictCount = new Set(conflicts.flatMap(([, files]) => files)).size || anomalyConflictCount(raw)
  const diff = anomaly?.base && anomaly.head ? compareHref(repo, anomaly.base, anomaly.head) : undefined
  const head = anomaly?.head || (summary.includes('外部推送') ? text.match(/\b[a-f\d]{7,64}\b/i)?.[0] : undefined)
  const commit = head && /^[a-f\d]{7,64}$/i.test(head) ? commitHref(repo, head) : undefined
  const hasDiff = !!(diff || commit || /^diff --git /m.test(raw))
  const output = raw || conflictCount || diff || commit ? <>
    {raw && <pre className="whitespace-pre-wrap wrap-anywhere font-mono text-(length:--ui-text-3) leading-relaxed">{raw}</pre>}
    {conflicts.length > 0 && <ul className="text-(length:--ui-text-3) wrap-anywhere">
      {conflicts.map(([task, files]) => <li key={task}><InlineMarkdown text={task} /> 冲突文件 · <code>{files.join('、')}</code></li>)}
    </ul>}
    {(diff || commit) && <a className="w-fit text-primary underline underline-offset-2" href={diff ?? commit}
      target="_blank" rel="noopener noreferrer">{diff ? '查看推送差异' : '查看来源提交差异'}</a>}
  </> : <p className="text-(length:--ui-text-3) text-muted-foreground">此告警未记录更多排查详情</p>
  return (
    <div data-message-id={update.id} data-status-level={update.level} className="chat-bot-row flex">
      <div className="chat-bot-avatar w-8 shrink-0" aria-hidden />
      <div className="chat-bot-content flex-1 min-w-0">
        <ChatCard data-core-card="anomaly">
          {!inlineAlert && <ChatStatusHead avatar={avatar(update.author, bot, 24)} name={name} at={update.at}
            label="异常告警" icon={TriangleAlert} tone="destructive" />}
          {acknowledged ? (
            <p role="status" className="line-clamp-1 text-(length:--ui-text-3)" title={description}>已知悉 · <InlineMarkdown text={description} /></p>
          ) : (
            <>
              <div className="grid min-w-0 gap-(--ui-space-4)">
                <p className={cn('line-clamp-2 font-semibold text-foreground', taskPill)} title={description}>
                  异常：<InlineMarkdown text={description} />
                </p>
                {summaryText && <p className={cn('line-clamp-1 text-(length:--ui-text-3) text-muted-foreground', taskPill)} title={summaryText}><InlineMarkdown text={summaryText} /></p>}
              </div>
              {!inlineAlert && <details className="group/anomaly min-w-0">
                <summary onClick={releaseFollow} className={cn(disclosure, cardRowClass, 'rounded-full! text-(length:--ui-text-3)!')}>
                  <span className="min-w-0 flex-1"><span className="group-open/anomaly:hidden">展开</span><span className="hidden group-open/anomaly:inline">收起</span>{hasDiff ? '完整 diff 与排查详情' : '排查详情'}{conflictCount && `（包含 ${conflictCount} 个冲突文件）`}</span>
                  <ChevronRight className="size-4 shrink-0 group-open/anomaly:rotate-90" aria-hidden />
                </summary>
                <div className="px-(--ui-space-12) pt-(--ui-space-8)">{output}</div>
              </details>}
              <ChatCardActions className="border-t pt-(--ui-space-8)"
                others={[{ size: 'compact', children: '查看详情', onClick: () => setDetailsOpen(true) }]}
                primary={{ size: 'compact', children: '我知道了', onClick: acknowledge }} />
            </>
          )}
        </ChatCard>
        <ModalDialog
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          title="异常告警详情"
          description={<>{name}{Number.isFinite(new Date(update.at).getTime()) && <> · <TimeAgo at={update.at} /></>}</>}
        >
          <p className={taskPill}><InlineMarkdown text={description} /></p>
          {summaryText && <p><InlineMarkdown text={summaryText} /></p>}
          {output}
        </ModalDialog>
      </div>
    </div>
  )
}

function VisibleStatus({ update, showHead, lookup, avatar, releaseFollow }: StatusUpdateProps & { update: GroupStatusUpdate; showHead: boolean }) {
  const { text, taskId, raw } = statusContent(update)
  const bot = lookup(update.author)
  const time = Number.isFinite(new Date(update.at).getTime())
  const description = taskId && !text.match(taskPatterns)?.includes(taskId) ? `${taskId} ${text}` : text
  return (
    <div data-message-id={update.id} data-status-level={update.level} className="chat-bot-row flex items-start">
      <div className="chat-bot-avatar w-8 shrink-0">{showHead && avatar(update.author, bot, 30)}</div>
      <div className="chat-bot-content flex-1 min-w-0">
        {showHead && (
          <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-sm font-semibold [overflow-wrap:anywhere]">{authorName(update.author, bot)}</span>
            {(update.author === 'pm' || bot?.role === 'pm') && <Pill tone="neutral" className="h-5">需求统筹</Pill>}
          </div>
        )}
        <ChatCard>
          <div className="chat-card-summary items-start!">
            <Check className="mt-0.5 size-4 shrink-0 text-success-ink" aria-hidden />
            <p className={cn('chat-card-summary-main text-sm leading-relaxed', taskPill)}>
              <span className="sr-only">里程碑：</span>
              <InlineMarkdown text={description} />
            </p>
            {time && <TimeAgo at={update.at} className="chat-card-summary-meta" />}
          </div>
          {raw && <div className="ms-6"><StatusOutput raw={raw} releaseFollow={releaseFollow} /></div>}
        </ChatCard>
      </div>
    </div>
  )
}

type ProcessEntry = ReturnType<typeof statusContent> & { update: GroupStatusUpdate }

function automaticReassignment({ update, description }: ProcessEntry) {
  // Match the queued-run recovery message in store/healing.go, including earlier messages
  // that lack task metadata. Manual reassignments and other handoffs use different wording.
  if (update.author !== 'pm') return
  const match = /^我已把 (T-\d+) 改派给 (@.+|可用的 bot)$/.exec(description)
  if (!match || (update.taskId && update.taskId !== match[1])) return
  return { taskId: match[1], destination: match[2] }
}

function ProcessRow({ entry, lookup, avatar, children, details, original, messageId }: Pick<StatusUpdateProps, 'lookup' | 'avatar'> & {
  entry: ProcessEntry
  children: ReactNode
  details?: ReactNode
  original?: boolean
  messageId?: string
}) {
  const { update } = entry
  const bot = lookup(update.author)
  const at = new Date(update.at)
  const validTime = Number.isFinite(at.getTime())
  return (
    <li data-message-id={messageId} className="relative grid grid-cols-[20px_8px_auto_minmax(0,1fr)] items-start gap-x-2">
      <div title={authorName(update.author, bot)}>
        {avatar(update.author, bot, 20)}
        {!bot && <span className="sr-only">{authorName(update.author)}</span>}
      </div>
      <span aria-hidden className="mt-2 size-1.5 justify-self-center rounded-full bg-muted-foreground/60" />
      <span aria-hidden className="absolute start-[31px] top-4 -bottom-2 w-px bg-border [li:last-child>&]:hidden" />
      <time dateTime={validTime ? at.toISOString() : undefined} className="col-start-3 row-start-1 text-xs leading-[1.4rem] whitespace-nowrap text-muted-foreground tabular-nums">
        {validTime ? (original ? formatBeijingFullDateTime(update.at).slice(-8) : formatBeijingTime(update.at)) : '时间未知'}
      </time>
      <div className={cn('col-start-4 row-start-1 min-w-0 text-sm leading-[1.4rem] [overflow-wrap:anywhere]', taskPill)}>
        {children}
      </div>
      {details}
    </li>
  )
}

function ProcessRecord({ entry, original, releaseFollow, ...props }: StatusUpdateProps & { entry: ProcessEntry; original?: boolean }) {
  const { update, taskId, raw } = entry
  const text = original ? entry.description : entry.text
  const sentence = original ? text : (text.match(/^[^。！？]+[。！？]?/)?.[0] ?? text)
  const needsTask = taskId && !sentence.match(taskPatterns)?.includes(taskId)
  return (
    <ProcessRow entry={entry} original={original} messageId={update.id} {...props}>
      {needsTask && <><InlineMarkdown text={taskId} />{' '}</>}
      <InlineMarkdown text={sentence} />
      <StatusOutput raw={[text.slice(sentence.length).trim(), raw].filter(Boolean).join('\n')} releaseFollow={releaseFollow} />
    </ProcessRow>
  )
}

function ProcessTimeline({ updates, ...props }: StatusUpdateProps & { updates: GroupStatusUpdate[] }) {
  const groups: { entries: ProcessEntry[]; reassignment: ReturnType<typeof automaticReassignment> }[] = []
  for (const update of updates) {
    const entry = { update, ...statusContent(update) }
    const reassignment = automaticReassignment(entry)
    const previous = groups.at(-1)
    if (previous && reassignment && previous.reassignment?.taskId === reassignment.taskId) {
      previous.entries.push(entry)
      previous.reassignment = reassignment
    } else {
      groups.push({ entries: [entry], reassignment })
    }
  }
  const latest = groups[groups.length - 1]
  const brief = latest.reassignment ? `${latest.reassignment.taskId} 自动改派` : latest.entries[0].summary
  return (
    <div className="chat-bot-row flex">
      <div className="chat-bot-avatar w-8 shrink-0" aria-hidden />
      <div className="chat-bot-content flex-1 min-w-0">
        <ChatCard compact className="group/process" render={<details data-status-process />}>
          <summary onClick={props.releaseFollow} className={cn(disclosure, 'chat-card-summary min-h-8 text-start text-sm leading-snug hover:text-foreground [@media(pointer:coarse)]:min-h-11')}>
            <span className="chat-card-summary-main flex items-baseline gap-(--ui-space-8) group-open/process:hidden">
              <span className="shrink-0 font-medium tabular-nums">已折叠 {updates.length} 条过程</span>
              <span className="min-w-0 truncate text-muted-foreground">{brief}</span>
            </span>
            <span className="hidden font-medium group-open/process:inline">收起过程</span>
            <ChevronDown className="chat-card-summary-meta size-4 text-muted-foreground motion-safe:transition-transform group-open/process:rotate-180" aria-hidden />
          </summary>
          <ol aria-label="过程时间轴" className="relative space-y-2 border-t pt-(--ui-space-8)">
            {groups.map(({ entries, reassignment }) => {
              const [first] = entries
              const last = entries[entries.length - 1]
              if (!reassignment || entries.length === 1) return <ProcessRecord key={first.update.id} entry={first} {...props} />
              return (
                <ProcessRow key={first.update.id} entry={last} lookup={props.lookup} avatar={props.avatar} details={
                  <details className="group/reassignment z-0 col-span-full min-w-0">
                    <summary onClick={props.releaseFollow} className={cn(disclosure, 'ms-11 flex min-h-8 w-fit max-w-full items-center gap-1 rounded-md pe-2 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11')}>
                      <ChevronDown className="size-3.5 shrink-0 -rotate-90 motion-safe:transition-transform group-open/reassignment:rotate-0 rtl:rotate-90" aria-hidden />
                      <span className="group-open/reassignment:hidden">查看改派明细</span>
                      <span className="hidden group-open/reassignment:inline">收起改派明细</span>
                    </summary>
                    <ol aria-label="原始改派记录" className="relative space-y-2 border-t pt-2">
                      {entries.map(entry => <ProcessRecord key={entry.update.id} entry={entry} original {...props} />)}
                    </ol>
                  </details>
                }>
                  <InlineMarkdown text={`${reassignment.taskId} 自动改派 ${entries.length} 次，最近去向 ${reassignment.destination}`} />
                </ProcessRow>
              )
            })}
          </ol>
        </ChatCard>
      </div>
    </div>
  )
}

function isKeyStatus(update: GroupStatusUpdate) {
  return update.level === 'milestone' || update.level === 'abnormal'
}

export function GroupStatusUpdates({ updates, tasks, pinned, filtered, ...props }: StatusUpdateProps & {
  updates: GroupStatusUpdate[]
  tasks: Map<string, Task>
  pinned: Set<string>
  filtered: boolean
}) {
  const rows: ReactNode[] = []
  let previousVisible: GroupStatusUpdate | undefined
  for (let index = 0; index < updates.length;) {
    const update = updates[index]
    if (isKeyStatus(update)) {
      const bot = props.lookup(update.author)
      const sameAuthor = previousVisible && (previousVisible.author === update.author || (bot && bot === props.lookup(previousVisible.author)))
      const Status = update.level === 'abnormal' ? AnomalyAlert : VisibleStatus
      rows.push(<Status key={update.id} update={update} showHead={!sameAuthor} {...props} />)
      previousVisible = update
      index++
    } else {
      let end = index + 1
      while (end < updates.length && !isKeyStatus(updates[end])) end++
      const entries = updates.slice(index, end)
      rows.push(groupRecords
        ? <Processes key={update.id} tasks={tasks} pinned={pinned} filtered={filtered} updates={entries}
            release={props.releaseFollow}
            render={entry => <ProcessRecord key={entry.id} entry={{ update: entry, ...statusContent(entry) }} {...props} />} />
        : <ProcessTimeline key={update.id} updates={entries} {...props} />)
      index = end
    }
  }
  return <div className="space-y-2" data-group-status-updates>{rows}</div>
}
