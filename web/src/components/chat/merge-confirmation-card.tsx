import { Check, CornerUpLeft, Loader2, TriangleAlert } from 'lucide-react'
import { Pill, TimeAgo } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { readAcceptance, unverifiedItems } from '@/lib/acceptance'
import { useTaskAction } from '@/lib/queries'
import type { AcceptanceItem, ResultCardMessage, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardInset, ChatCardText, ChatCardTitle, TaskRef, TaskRefChip } from './card'

export function isMergeConfirmation(m: ResultCardMessage) {
  return m.conversationId.startsWith('group:') && m.phase === 'result' && (m.unverified ?? m.acceptanceResult?.unverified ?? 0) > 0 &&
    (!!m.mergeDecision || !!(m.actions?.some(a => a.id === 'merge') && m.actions.some(a => a.id === 'back')))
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
  const result = readAcceptance(m.acceptanceResult)
  const items = result?.items
  const total = result?.total ?? items?.length
  const passed = items?.filter(item => item.status === 'pass' || (!item.status && item.passed)).length
  const count = m.unverified ?? result?.unverified
  const decision = m.mergeDecision
  const merged = decision?.state === 'merged'
  const title = task?.title ?? '任务名称未知'
  const unchecked = result ? unverifiedItems(result).map(item => item.description) : []
  const criteria = m.acceptance?.criteria ?? (unchecked.length !== count ? task?.criteria : undefined)
  const unverified = criteria?.filter(c => c.status === 'unverified').map(c => c.text)
  const descriptions = unverified?.length === count ? unverified : unchecked
  const taskRef = <TaskRef id={m.taskId} title={task?.title} onClick={onTaskClick} />
  const run = (action: 'back' | 'merge') => act.mutate({ taskId: m.taskId, action, echo: false })

  const report = (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant={decision ? 'outline' : 'link'} className={decision ? undefined : 'h-auto max-w-full justify-start whitespace-normal px-0 py-1 text-start text-xs text-muted-foreground lg:min-h-8'} />}>
        {decision ? '查看检查报告' : total === undefined ? '查看完整检查报告 ▸' : `查看完整 ${total} 项检查报告 ▸`}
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
                <span className={cn('shrink-0 text-xs', item.status === 'unverified' ? 'text-warning' : 'text-muted-foreground')}>{checkLabel(item)}</span>
              </li>
            ))}
          </ol>
        ) : <p className="text-muted-foreground">这条消息没有保存完整的检查明细。</p>}
      </DialogContent>
    </Dialog>
  )

  if (decision) {
    const Icon = merged ? Check : CornerUpLeft
    return (
      <ChatCard className={merged ? 'bg-success/8' : 'bg-warning/8'}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
          <div className="flex min-w-0 flex-[1_1_18rem] items-start gap-2">
            <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full', merged ? 'bg-success text-success-foreground' : 'bg-warning text-warning-foreground')}>
              <Icon className="size-3" aria-hidden />
            </span>
            <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold">
                {decision.state === 'merged'
                  ? `已人工确认并合并至 ${decision.targetBranch}（${decision.mergeSha.slice(0, 7)}）`
                  : '已打回修改'}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <span className="inline-flex items-center gap-1 align-baseline"><span className="size-1.5 rounded-full bg-primary" aria-hidden />{taskRef}</span>
                {' '}{title} · {merged ? '已放行' : '仍有'} {count} 条未验证验收标准 · 由 {decision.by} {merged ? '确认' : '打回'} · <TimeAgo at={decision.at} />
              </p>
            </div>
          </div>
          <div className="ms-auto">{report}</div>
        </div>
      </ChatCard>
    )
  }

  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText className="gap-2 pb-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <TaskRefChip dot="bg-primary" className="rounded-full bg-muted/60 px-2 py-1 [&_button]:text-foreground">{taskRef}</TaskRefChip>
          <Pill tone="warning" icon={TriangleAlert}>{count} 条未验证 · 待确认合并</Pill>
          <span className="ms-auto min-w-0 text-end text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
            {passed ?? '未知'}/{total ?? '未知'} 项已通过 · {task?.branch || m.commit?.branch || '分支未知'}
          </span>
        </div>
        <ChatCardTitle className="font-semibold">{title} 存在未覆盖的验收项，已暂缓自动合并</ChatCardTitle>
      </ChatCardText>
      <ChatCardInset className="gap-2 px-2 pb-2">
        <div className="min-w-0 space-y-1 rounded-lg bg-warning/8 px-2 py-2 text-[13px] [overflow-wrap:anywhere]">
          <p className="font-medium">未验证验收标准（{count}）</p>
          {descriptions?.length ? (
            <ul className="space-y-1" role="list">
              {descriptions.map((description, i) => (
                <li key={i} className="flex min-w-0 items-start gap-2 leading-relaxed">
                  <span className="mt-[0.35em] size-3 shrink-0 rounded-full border border-warning" aria-hidden />
                  <span className="min-w-0">{description}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">这条消息没有保存未验证条目的描述。</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-2">
          {report}
          <div className="ms-auto flex flex-wrap justify-end gap-1.5">
            <Button type="button" variant="outline" disabled={act.isPending} onClick={() => run('back')}>
              {act.isPending && act.variables.action === 'back' && <Loader2 className="animate-spin" aria-hidden />}
              打回修改
            </Button>
            <Button type="button" disabled={act.isPending} onClick={() => run('merge')}>
              {act.isPending && act.variables.action === 'merge' && <Loader2 className="animate-spin" aria-hidden />}
              确认并合并
            </Button>
          </div>
          {act.isError && <p role="alert" className="w-full text-xs text-destructive">操作未完成，可重试。</p>}
        </div>
      </ChatCardInset>
    </ChatCard>
  )
}
