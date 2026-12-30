import { Fragment, useState } from 'react'
import { Check, ChevronRight, Clock, TriangleAlert } from 'lucide-react'
import { Action, SideSheet } from '@/components/patterns'
import { MemberAvatar } from '@/components/bot/avatar'
import { TimeAgo } from '@/components/common'
import { useInbox, useResetQuota, useResolveInbox, useRuns, useSpaces } from '@/lib/queries'
import type { Bot, Task, TextMessage } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingTime } from '@/lib/wait-reason'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardEyebrow, ChatCardInset, ChatCardTitle } from './card'
import { Markdown } from './markdown'
import { TaskChip } from './thinking'

type Quota = NonNullable<TextMessage['quota']>

function QuotaLog({ taskId, runId, detail }: { taskId: string; runId: string; detail?: string }) {
  const runs = useRuns(taskId)
  return (
    <div className="mt-2 border-t pt-2 text-xs leading-5 text-muted-foreground">
      {detail && <div className="mb-2"><Markdown text={detail} /></div>}
      {runs.isPending ? '正在读取日志…' : runs.isError ? '日志读取失败' : !runs.data.length ? '暂无运行记录' :
        runs.data.map(run => (
          <p key={run.id} className={run.id === runId ? 'font-medium text-foreground' : undefined}>
            {run.id} · {run.startedAt ? formatBeijingDateTime(run.startedAt) : '等待派工'} · {run.summary}
          </p>
        ))}
    </div>
  )
}


export function QuotaCard({ quota, detail, at, bot, tasks, onTaskClick }: {
  quota: Quota
  detail?: string
  at: number
  bot?: Bot
  tasks: Map<string, Task>
  onTaskClick?: (id: string) => void
}) {
  const { target, released, runId, waitMinutes } = quota
  const space = useSpaces().data?.find(s => s.id === target.spaceId)
  const engine = space?.engines.find(e => target.instanceId ? e.instanceId === target.instanceId : e.name === target.name)
  const reminder = useInbox().data?.find(item => item.id === quota.reminderId)
  const waiting = quota.waiting || reminder?.waiting
  const accountWide = engine?.state === 'limited' && !engine.limitBot && !target.localPause
  const taskIds = [...new Set([...quota.taskIds, ...(reminder?.affectedTasks ?? [])
    .filter(task => task.state === 'parked' && tasks.has(task.id))
    .map(task => task.id)])]
  const reset = useResetQuota()
  const wait = useResolveInbox()
  const [open, setOpen] = useState(false)
  const [sheet, setSheet] = useState(false)
  const busy = reset.isPending || wait.isPending
  const title = `${space?.name ?? target.spaceId} · ${target.name}`
  const until = quota.manualOnly ? undefined : engine?.until
  const amount = (value?: number) => value == null ? '未知' : value + (quota.unit ?? '')
  const member = (
    <span className="inline-flex max-w-full items-center gap-1 align-middle">
      {bot && <MemberAvatar bot={bot} size={18} quotaLimited={!released} />}
      <span>{bot?.name ?? engine?.limitBotName ?? quota.botId}</span>
    </span>
  )
  const chip = (id: string) => <TaskChip key={id} id={id} task={tasks.get(id)} bot={bot} onClick={onTaskClick} />
  const log = open && taskIds[0] && <QuotaLog taskId={taskIds[0]} runId={runId} detail={detail} />
  const toggle = { 'aria-expanded': open, onClick: () => setOpen(value => !value) }

  if (released) return (
    <ChatCard>
      <div role="status" className="contents">
        <ChatCardEyebrow icon={Check} tone="success">{bot?.name ?? engine?.limitBotName ?? quota.botId} · <TimeAgo at={released.at} /></ChatCardEyebrow>
        <ChatCardTitle>{released.manual ? '额度限制已解除，任务重新入队' : '额度恢复，任务重新入队'}</ChatCardTitle>
        <ChatCardBody>
          {released.requeued.length > 0
            ? <>{released.requeued.map((id, index) => <Fragment key={id}>{index > 0 && '、'}{chip(id)}</Fragment>)} 将按原顺序继续，{member} 恢复派工。</>
            : <>{member} 恢复派工。</>}
          <span className="sr-only">{title} 额度限制已解除</span>
        </ChatCardBody>
      </div>
    </ChatCard>
  )

  // Cadora Iris 额度限制 (07): one bot paused vs a shared account; 解除暂停 lives in the 额度限制 sheet.
  const retry = quota.manualOnly ? '需要手动处理。' : until ? `预计 ${formatBeijingTime(until)} 重新探测。` : '等待额度恢复。'
  return (
    <ChatCard busy={busy} data-quota={accountWide ? 'account' : 'bot'} data-chat-pending={!waiting && (!accountWide || quota.manualOnly) || undefined}>
      {accountWide ? <>
        <ChatCardEyebrow icon={TriangleAlert} tone="warning">{title}</ChatCardEyebrow>
        <ChatCardTitle>共用账号暂时无法派工</ChatCardTitle>
        <ChatCardBody>
          {taskIds.length ? `${taskIds.length} 个任务在等待。` : ''}{quota.reason.replace(/[。.]$/, '')}，{quota.manualOnly ? '需要手动处理。' : '系统每分钟探测一次。'}
          <span className="sr-only"><TimeAgo at={at} /></span>
        </ChatCardBody>
        {log}
        <ChatCardActions
          others={taskIds.length ? [{ variant: 'ghost' as const, ...toggle, children: open ? '收起日志' : '看日志' }] : []}
          primary={{ 'aria-haspopup': 'dialog', onClick: () => setSheet(true), children: '看受影响任务' }}
        />
      </> : <>
        <ChatCardEyebrow icon={TriangleAlert} tone="warning">{bot?.name ?? engine?.limitBotName ?? quota.botId} · 额度受限</ChatCardEyebrow>
        <ChatCardTitle>仅暂停 {member} 的派工</ChatCardTitle>
        <ChatCardBody>
          其他成员继续工作。{retry}
          <button type="button" aria-haspopup="dialog" onClick={() => setSheet(true)} className="ms-(--ui-space-4) text-(--ui-primary-ink) hover:underline">查看详情</button>
          <span className="sr-only"><TimeAgo at={at} /> · 原因：{quota.reason}</span>
        </ChatCardBody>
        {taskIds.length > 0 && (
          <ChatCardInset>
            <ul aria-label={`受影响挂起任务 (${taskIds.length})`} className="grid gap-(--ui-space-8)">
              {taskIds.map(id => (
                <li key={id} className="flex min-w-0 items-center gap-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-2) before:size-(--ui-space-4) before:shrink-0 before:rounded-full before:bg-current">
                  <button type="button" onClick={() => onTaskClick?.(id)} className="min-w-0 truncate text-start hover:text-(--ui-ink-1)">
                    {id} · {tasks.get(id)?.title ?? '任务详情'}
                  </button>
                </li>
              ))}
            </ul>
          </ChatCardInset>
        )}
        <div className="flex justify-end">
          <Action variant="secondary" className="iris-running-action" busy={wait.isPending} disabled={reset.isPending || waiting}
            onClick={() => wait.mutate(quota.reminderId)}>{waiting ? '等待恢复中' : '等它恢复'}</Action>
        </div>
      </>}
      {(reset.error || wait.error || (reset.isSuccess && engine?.state === 'limited')) &&
        <p role="alert" className="mt-2 text-xs text-destructive">{reset.error?.message ?? wait.error?.message ?? '重试后仍受限，任务继续挂起'}</p>}
      {/* Cadora Iris 额度限制 (B 25): why it paused, when it retries, what waits, and the two choices. */}
      <SideSheet open={sheet} onOpenChange={setSheet} title="额度限制"
        footer={<>
          <Action variant="secondary" busy={wait.isPending} disabled={reset.isPending || waiting}
            onClick={() => wait.mutate(quota.reminderId, { onSuccess: () => setSheet(false) })}>{waiting ? '等待恢复中' : '等它恢复'}</Action>
          <Action variant="primary" busy={reset.isPending} disabled={wait.isPending || engine?.state !== 'limited'}
            onClick={() => reset.mutate({ id: target.spaceId, engine: target.instanceId ?? target.name })}>解除暂停</Action>
        </>}>
        <div className="grid gap-(--ui-space-20)" data-testid="quota-sheet">
          <div className="grid gap-(--ui-space-12)">
            <h3 className="text-(length:--ui-text-card) font-bold text-(--ui-ink-1)">
              {accountWide ? '该账号下所有 Bot 暂停派工' : `${bot?.name ?? engine?.limitBotName ?? quota.botId} 暂停派工`}
            </h3>
            <p className="text-(length:--ui-text-chat) leading-relaxed text-(--ui-ink-2)">
              {quota.reason.replace(/[。.]$/, '')}。{accountWide ? '同一账号的成员都要等额度恢复。' : '其他成员仍可接收新任务。'}
            </p>
            <p className="text-(length:--ui-text-3) text-(--iris-muted)">
              {title}
              {quota.window && ` · ${quota.window === 'five_hour' ? '5 小时' : quota.window === 'seven_day' ? '7 天' : quota.window}窗口`}
              {!!waitMinutes && ` · 本地规则等待 ${waitMinutes % 60 ? waitMinutes + ' 分钟' : waitMinutes / 60 + 'h'}`}
              {` · 剩余${amount(quota.remaining)}${quota.limit != null ? ` / 上限 ${amount(quota.limit)}` : ''}`}
            </p>
          </div>
          <div className="iris-callout">
            <p className="iris-callout-title"><Clock aria-hidden />
              {quota.manualOnly ? '需要手动解除' : until ? `预计 ${formatBeijingTime(until)} 自动重试` : '等待额度恢复后自动重试'}
            </p>
            <p className="iris-callout-detail">{quota.manualOnly ? '这类限制不会自动恢复，确认额度后点「解除暂停」。' : '每分钟重新探测，无需手动刷新。'}</p>
          </div>
          {(taskIds.length ? taskIds : [undefined]).map(id => (
            <div key={id ?? 'none'} className="border-b border-(--iris-row-seam) pb-(--ui-space-12)">
              <div className="flex items-center gap-(--ui-space-12)">
                {id
                  ? <button type="button" onClick={() => { setSheet(false); onTaskClick?.(id) }} className="grid min-w-0 flex-1 gap-(--ui-space-4) text-start">
                      <span className="text-(length:--ui-text-2) font-medium text-(--ui-ink-1)">{id} · 挂起</span>
                      <span className="truncate text-(length:--ui-text-detail) text-(--iris-muted)">{tasks.get(id)?.title ?? '任务详情'}</span>
                    </button>
                  : <span className="min-w-0 flex-1 text-(length:--ui-text-2) text-(--ui-ink-2)">没有挂起的任务</span>}
                {id && <button type="button" {...toggle} className="inline-flex shrink-0 items-center gap-(--ui-space-4) text-(length:--ui-text-2) text-(--ui-ink-2) hover:text-(--ui-ink-1)">
                  {open ? '收起日志' : '看日志'}<ChevronRight aria-hidden className="size-(--ui-icon-sm)" />
                </button>}
              </div>
              {id === (taskIds[0]) && log}
            </div>
          ))}
          {(reset.error || (reset.isSuccess && engine?.state === 'limited')) &&
            <p role="alert" className="text-(length:--ui-text-3) text-destructive">{reset.error?.message ?? '重试后仍受限，任务继续挂起'}</p>}
        </div>
      </SideSheet>
    </ChatCard>
  )
}
