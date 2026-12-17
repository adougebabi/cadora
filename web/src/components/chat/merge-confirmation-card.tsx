import { Check, CornerUpLeft, Loader2, TriangleAlert } from 'lucide-react'
import { Pill, TimeAgo } from '@/components/common'
import { Action, Text } from '@/components/patterns'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { readAcceptance, unverifiedItems } from '@/lib/acceptance'
import { useTaskAction } from '@/lib/queries'
import type { AcceptanceItem, ResultCardMessage, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardActions, ChatCardInset, ChatCardText, ChatCardTitle, TaskRef, TaskRefChip } from './card'

export function isMergeConfirmation(m: ResultCardMessage) {
  return m.conversationId.startsWith('group:') && m.phase === 'result' && (
    !!m.unverifiedMerge ||
    ((m.unverified ?? m.acceptanceResult?.unverified ?? 0) > 0 &&
      !!m.actions?.some(a => a.id === 'merge') && m.actions.some(a => a.id === 'back'))
  )
}

function checkLabel(item: AcceptanceItem) {
  switch (item.status) {
    case 'unverified': return '未验证'
    case 'baseline_fail': return '基线失败'
    case 'skip': return '已跳过'
    case 'error': return '检查异常'
    default: return item.passed ? '已通过' : '未通过'
  }
}

export function MergeConfirmationCard({ m, task, onTaskClick }: {
  m: ResultCardMessage
  task?: Task
  onTaskClick?: (id: string) => void
}) {
  const act = useTaskAction()
  const merge = m.unverifiedMerge
  const result = readAcceptance(m.acceptanceResult)
  const items = result?.items
  const total = merge?.totalChecks ?? result?.total ?? items?.length
  const passed = merge?.passedChecks ?? items?.filter(item => item.status === 'pass' || (!item.status && item.passed)).length
  const count = merge?.unverifiedCriteria.length ?? m.unverified ?? result?.unverified
  const state = merge?.state ?? 'pending'
  const title = m.taskTitle || task?.title || '任务名称未知'
  const branch = merge ? merge.branch : m.commit?.branch || task?.branch
  const unchecked = result ? unverifiedItems(result) : []
  const criteria = m.acceptance?.criteria ?? (unchecked.length !== count ? task?.criteria : undefined)
  const legacyCriteria = criteria?.filter(c => c.status === 'unverified').map(c => ({ id: c.id, description: c.text }))
  const unverified = merge?.unverifiedCriteria ?? (legacyCriteria?.length === count ? legacyCriteria : unchecked)
  const taskRef = <TaskRef id={m.taskId} title={title} onClick={onTaskClick} />
  const describeAction = (action: 'back' | 'merge', label: string) => ({
    busy: act.isPending && act.variables.action === action,
    disabled: act.isPending && act.variables.action !== action,
    onClick: () => act.mutate({ taskId: m.taskId, action, echo: false }),
    children: <>
      {act.isPending && act.variables.action === action && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
      {label}
    </>,
  })

  const report = (
    <Dialog>
      <DialogTrigger render={<Action variant={state === 'pending' ? 'ghost' : 'secondary'} />}>
        {state !== 'pending' ? '查看检查报告' : total === undefined ? '查看完整检查报告 ▸' : `查看完整 ${total} 项检查报告 ▸`}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogTitle className="pr-11">检查报告</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">{m.taskId} {title}</DialogDescription>
        {items?.length ? (
          <ol className="divide-y border-y">
            {items.map((item, i) => (
              <li key={i} className="flex min-w-0 items-start justify-between gap-3 py-2 [overflow-wrap:anywhere]">
                <div className="min-w-0">
                  <p>{item.description}</p>
                  {item.reason && <p className="mt-1 text-xs text-muted-foreground">{item.reason}</p>}
                </div>
                <span className={cn('shrink-0 text-xs', item.status === 'unverified' ? 'text-warning-ink' : 'text-muted-foreground')}>{checkLabel(item)}</span>
              </li>
            ))}
          </ol>
        ) : <p className="text-muted-foreground">这条消息没有保存完整的检查明细</p>}
      </DialogContent>
    </Dialog>
  )

  if (state !== 'pending') {
    const merged = state === 'merged'
    const returned = state === 'returned'
    const Icon = merged ? Check : returned ? CornerUpLeft : Loader2
    const by = returned ? merge?.returnedBy : merge?.confirmedBy
    const actor = by === 'user' ? '用户' : by === 'pm' ? 'PM' : by || '未知人员'
    const at = returned ? merge?.returnedAt : merge?.confirmedAt
    const target = merge?.targetBranch || '未知分支'
    const headline = merged
      ? merge?.mergeSha ? `已人工确认并合并至 ${target}（${merge.mergeSha.slice(0, 7)}）` : m.headline
      : returned ? '已打回修改' : '已人工确认，等待合并'
    return (
      <ChatCard>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-[1_1_18rem] items-start gap-2">
            <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full', merged ? 'bg-success text-success-foreground' : 'bg-warning text-warning-foreground')}>
              <Icon className={cn('size-3', state === 'confirmed' && 'motion-safe:animate-spin')} aria-hidden />
            </span>
            <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
              <ChatCardTitle>{headline}</ChatCardTitle>
              <Text kind="meta" render={<p />}>
                <span className="inline-flex items-center gap-1 align-baseline"><span className="size-1.5 rounded-full bg-primary" aria-hidden />{taskRef}</span>
                {' '}{title} · {returned ? '仍有' : '已放行'} {count} 条未验证验收标准 · 由 {actor} {returned ? '打回' : '确认'} · {at ? <TimeAgo at={at} /> : '时间未知'}
              </Text>
            </div>
          </div>
          <div className="ms-auto">{report}</div>
        </div>
      </ChatCard>
    )
  }

  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <TaskRefChip dot="bg-primary" className="rounded-full bg-muted/60 px-2 py-1 [&_button]:text-foreground">{taskRef}</TaskRefChip>
          <Pill tone="warning" icon={TriangleAlert}>{count} 条未验证 · 待确认合并</Pill>
          <span className="ms-auto min-w-0 text-end text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
            {passed ?? '未知'}/{total ?? '未知'} 项已通过 · {branch || '分支未知'}
          </span>
        </div>
        <ChatCardTitle>{title} 存在未覆盖的验收项，已暂缓自动合并</ChatCardTitle>
      </ChatCardText>
      <ChatCardInset>
        <div className="min-w-0 space-y-1">
          <p className="font-medium">未验证验收标准（{count}）</p>
          {unverified?.length ? (
            <ul className="space-y-1" role="list">
              {unverified.map(({ id, description }) => (
                <li key={id} className="flex min-w-0 items-start gap-2 leading-relaxed">
                  <span className="mt-[0.35em] size-3 shrink-0 rounded-full border border-warning" aria-hidden />
                  <span className="min-w-0">{description}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">这条消息没有保存未验证条目的描述</p>}
        </div>
        <div className="self-start">{report}</div>
        <ChatCardActions
          others={[describeAction('back', '打回修改')]}
          primary={describeAction('merge', '确认并合并')}
        />
        {act.isError && <p role="alert" className="text-destructive">操作未完成，可重试。</p>}
      </ChatCardInset>
    </ChatCard>
  )
}
