import { compactCards } from '@/components/chat/presentation'
import { Check, CornerUpLeft, Loader2, TriangleAlert } from 'lucide-react'
import { TimeAgo } from '@/components/common'
import { Action, ModalDialog, Text } from '@/components/patterns'
import { readAcceptance, unverifiedItems } from '@/lib/acceptance'
import { useTaskAction } from '@/lib/queries'
import type { AcceptanceItem, ResultCardMessage, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardEyebrow, ChatCardInset, ChatCardTitle, TaskRef } from './card'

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
    <ModalDialog
      trigger={
        state === 'pending'
          ? <button type="button" className="min-w-0 text-start hover:text-(--ui-ink-1) hover:underline">查看完整报告{total === undefined ? '' : `（${total} 项检查）`}</button>
          : <Action variant="secondary">查看检查报告</Action>
      }
      title="检查报告"
      description={`${m.taskId} ${title}`}
      size="lg"
    >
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
    </ModalDialog>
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

  // Cadora Iris 暂缓合并 (06): what is unproved and the report as one list, then 退回修改 / 核对后合并.
  const shown = unverified?.slice(0, 3) ?? []
  const bullet = 'flex min-w-0 items-start gap-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-2) before:mt-(--ui-space-8) before:size-(--ui-space-4) before:shrink-0 before:rounded-full before:bg-current'
  return (
    <ChatCard busy={act.isPending} data-merge-confirmation="pending">
      <ChatCardEyebrow icon={TriangleAlert} tone="warning">{taskRef} · 自动合并暂停</ChatCardEyebrow>
      <ChatCardTitle>{title}{!compactCards && <>还有 {count} 项未验证</>}</ChatCardTitle>
      <ChatCardBody>{compactCards ? <div className="lc-merge">
        <b>{count ?? '部分'} 项未验证</b>
        <span>{passed != null ? passed + ' 项通过' : '通过数未知'}</span>
        <span>分支 {branch || '未知'}</span>
      </div>:<>已通过 {passed ?? '未知'} 项{total != null ? ` / 共 ${total} 项` : ''}。请确认未验证的标准没问题再合并到 {branch || '目标分支'}。</>}</ChatCardBody>
      <ChatCardInset>
        <ul className="grid gap-(--ui-space-8)" role="list" aria-label={`未验证验收标准（${count}）`}>
          {shown.length ? shown.map(({ id, description }) => <li key={id} className={bullet}><span className="min-w-0">{description}</span></li>)
            : <li className={bullet}><span className="min-w-0 text-muted-foreground">这条消息没有保存未验证条目的描述</span></li>}
          {(unverified?.length ?? 0) > shown.length && <li className={bullet}><span className="min-w-0 text-(--iris-muted)">另有 {(unverified?.length ?? 0) - shown.length} 项</span></li>}
          <li className={compactCards ? "lc-report" : bullet}>{report}</li>
        </ul>
      </ChatCardInset>
      <ChatCardActions
        others={[describeAction('back', '退回修改')]}
        primary={describeAction('merge', '核对后合并')}
      />
      {act.isError && <p role="alert" className="text-destructive">操作未完成，可重试。</p>}
    </ChatCard>
  )
}
