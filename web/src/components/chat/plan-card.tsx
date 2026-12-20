import { Link } from '@tanstack/react-router'
import { ChevronRight, Hourglass, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Pill } from '@/components/common'
import { Action, Text } from '@/components/patterns'
import type { ResultCardMessage, Task } from '@/lib/types'
import { ChatCardBody, ChatCardMeta, ChatCardText, ChatCardTitle, ReportCard, SourceTaskRef } from './card'
import { InlineMarkdown } from './markdown'

export function PlanCard({ m, task, version, onTaskClick }: {
  m: ResultCardMessage
  task: Task
  version: number
  onTaskClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const historical = task.plan != null && task.plan.version !== version
  const plan = historical ? undefined : task.plan?.plan
  const waiting = task.state === 'awaiting_approval' && !historical
  const risks = plan?.risks?.map(({ risk }) => risk.trim()).filter(Boolean) ?? []
  const taskCriteria = historical ? [] : task.criteria?.map(({ text }) => text.trim()).filter(Boolean) ?? []
  const criteria = taskCriteria.length
    ? taskCriteria
    : plan?.tasks?.flatMap(item => item.criteria ?? []).map(text => text.trim()).filter(Boolean) ?? []
  const count = plan?.tasks?.length
  const summary = plan?.summary?.trim() || m.detail?.trim()
  const taskRoute = { to: '/p/$pid/task/$tid', params: { pid: task.projectId, tid: task.id } } as const

  return (
    <ReportCard>
      <ChatCardText>
        <ChatCardMeta className="min-w-0 justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
            <SourceTaskRef id={task.id} task={task} onClick={onTaskClick} />
            <Pill tone="neutral" className="tabular-nums">v{version}</Pill>
            {waiting ? <Pill tone="warning" icon={Hourglass}>待确认</Pill> : (
              <Pill tone="neutral">{historical ? '历史方案' : t(`taskState.${task.state}`, { defaultValue: '方案未标注处理状态' })}</Pill>
            )}
          </div>
          <Link
            {...taskRoute}
            hash="technical-plan"
            className="ms-auto inline-flex min-h-(--ui-control-h-compact) max-w-full items-center gap-1 rounded-sm hover:text-(--ui-ink-1) hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-focus) [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch)"
          >
            查看完整方案文档 <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          </Link>
        </ChatCardMeta>
        <ChatCardTitle>{task.title?.trim() || '技术方案未提供标题'}</ChatCardTitle>
        <ChatCardBody>
          <dl className="grid gap-(--ui-space-8)">
            <div data-plan-point="change">
              <dt className="inline font-medium text-(--ui-ink-1)">核心改动：</dt>
              <dd className="inline"><InlineMarkdown text={summary || '本版方案未提供改动摘要。'} /></dd>
            </div>
            <div data-plan-point="risk" className="flex min-w-0 items-start gap-(--ui-space-4) text-(--ui-warning-ink)">
              <dt className="flex shrink-0 items-center gap-(--ui-space-4) font-medium">
                <TriangleAlert className="size-4 shrink-0 text-(--ui-warning)" aria-hidden />
                风险提示：
              </dt>
              <dd className="min-w-0">
                {risks.length
                  ? risks.map((risk, index) => <p key={index}><InlineMarkdown text={risk} /></p>)
                  : plan ? '本版方案未列出风险。' : '这条消息未附上本版的风险说明。'}
              </dd>
            </div>
            <div data-plan-point="criteria">
              <dt className="inline font-medium text-(--ui-ink-1)">验收标准：</dt>
              {criteria.length > 1
                ? <dd><ul className="list-disc ps-(--ui-space-16)">{criteria.map((item, index) => <li key={index}><InlineMarkdown text={item} /></li>)}</ul></dd>
                : <dd className="inline"><InlineMarkdown text={criteria[0] || '本版方案未提供具体的验收条件。'} /></dd>}
            </div>
          </dl>
        </ChatCardBody>
      </ChatCardText>
      {waiting && (
        <footer data-plan-actions="" className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
          <Text kind="meta">{count ? `确认后自动创建 ${count} 个开发任务` : count === 0 ? '本版方案未列出可创建的开发任务。' : '方案未附任务清单，无法显示拆解数量。'}</Text>
          <div className="ms-auto flex max-w-full flex-wrap justify-end gap-(--ui-space-8)">
            <Action variant="secondary" size="compact" render={<Link {...taskRoute} hash="plan-feedback" />} nativeButton={false} role="link">
              退回修改
            </Action>
            <Action variant="primary" size="compact" render={<Link {...taskRoute} hash="plan-approve" />} nativeButton={false} role="link">
              确认方案并开任务
            </Action>
          </div>
        </footer>
      )}
    </ReportCard>
  )
}
