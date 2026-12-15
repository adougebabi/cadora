import { Link } from '@tanstack/react-router'
import { ChevronRight, Hourglass, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Pill } from '@/components/common'
import { buttonVariants } from '@/components/ui/button'
import type { ResultCardMessage, Task } from '@/lib/types'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, ReportTaskRef } from './card'
import { Markdown } from './markdown'

export function PlanCard({ m, task, version, onTaskClick }: {
  m: ResultCardMessage
  task: Task
  version: number
  onTaskClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const plan = task.plan?.version === version ? task.plan.plan : undefined
  const waiting = task.state === 'awaiting_approval' && (!task.plan || Boolean(plan))
  const risk = plan?.risks?.[0]
  const count = plan?.tasks.length
  const summary = plan?.summary || m.detail
  const taskRoute = { to: '/p/$pid/task/$tid', params: { pid: task.projectId, tid: task.id } } as const

  return (
    <ChatCard>
      <ChatCardText>
        <ChatCardMeta>
          {onTaskClick ? <ReportTaskRef id={task.id} title={task.title} onClick={onTaskClick} /> : <span>{task.id}</span>}
          <Pill tone="neutral" className="tabular-nums">v{version}</Pill>
          {waiting ? <Pill tone="warning" icon={Hourglass}>待确认方案</Pill> : (
            <Pill tone="neutral">{task.plan && !plan ? '历史版本' : t(`taskState.${task.state}`)}</Pill>
          )}
          <Link
            {...taskRoute}
            hash="technical-plan"
            className="inline-flex min-h-8 max-w-full basis-full items-center gap-1 rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 @lg:ms-auto @lg:basis-auto [@media(pointer:coarse)]:min-h-11"
          >
            查看完整方案文档 <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          </Link>
        </ChatCardMeta>
        <ChatCardTitle className="font-semibold">{task.title}</ChatCardTitle>
        {summary && (
          <ChatCardBody className="text-foreground">
            <Markdown text={count ? `${summary}（拟拆分为 ${count} 个开发任务）` : summary} lead={<span className="font-medium">核心改动：</span>} />
          </ChatCardBody>
        )}
        {risk && (
          <p className="flex items-start gap-1.5 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <span><span className="font-medium">风险提示：</span>{risk.risk}</span>
          </p>
        )}
      </ChatCardText>
      {waiting && (
        <ChatCardInset className="px-4 pb-3">
          <footer className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-muted-foreground">{count ? `确认后将自动拆解并派发 ${count} 个子任务` : '确认后将按方案拆分开发任务'}</p>
            <div className="ms-auto max-w-full">
              <ChatCardActions>
                <Link {...taskRoute} hash="plan-feedback" className={buttonVariants({ variant: 'outline', size: 'touch', className: 'px-2.5 text-[13px]' })}>退回修改</Link>
                <Link {...taskRoute} hash="plan-approve" className={buttonVariants({ size: 'touch', className: 'px-2.5 text-[13px]' })}>确认方案并拆任务</Link>
              </ChatCardActions>
            </div>
          </footer>
        </ChatCardInset>
      )}
    </ChatCard>
  )
}
