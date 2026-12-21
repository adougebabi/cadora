import { Link } from '@tanstack/react-router'
import { Check, ChevronRight, CircleCheck, FileText, Hourglass, TriangleAlert } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Pill } from '@/components/common'
import { Action, Control, Field, Text } from '@/components/patterns'
import { useFeedback, useTask } from '@/lib/queries'
import type { ResultCardMessage, Task, TechPlan } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCardBody, ChatCardMeta, ChatCardText, ChatCardTitle, ReportCard, SourceTaskRef } from './card'
import { InlineMarkdown } from './markdown'

function PlanQuestions({ taskId, questions, waiting, answer }: {
  taskId: string
  questions: NonNullable<TechPlan['questions']>
  waiting: boolean
  answer?: string
}) {
  const headingId = useId()
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const feedback = useFeedback()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!waiting || !text || feedback.isPending) return
    feedback.mutate({ taskId, text })
  }

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-(--ui-space-12)">
      <h3 id={headingId} className="font-medium text-(--ui-ink-1)">{answer ? '已回答的问题' : '待拍板问题'}</h3>
      <ol className="grid min-w-0 list-decimal gap-(--ui-space-12) ps-(--ui-space-20) [overflow-wrap:anywhere]">
        {questions.map(({ question, options }, index) => (
          <li key={index}>
            <p className="font-medium text-(--ui-ink-1)">{question}</p>
            {!!options?.length && (
              <ul className="mt-(--ui-space-4) grid list-disc gap-(--ui-space-4) ps-(--ui-space-16)">
                {options.map(({ label, detail, recommended }, optionIndex) => (
                  <li key={optionIndex}>
                    {label}
                    {recommended && (
                      <span className="ms-(--ui-space-8) inline-flex items-center gap-(--ui-space-4) whitespace-nowrap align-middle font-medium text-(length:--ui-text-3) text-(--ui-ink-1)">
                        <Check className="size-(--ui-space-12) shrink-0" aria-hidden />
                        推荐
                      </span>
                    )}
                    {detail && <p>{detail}</p>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {answer ? (
        <div role="status" className="grid min-w-0 gap-(--ui-space-4)">
          <h4 className="flex items-center gap-(--ui-space-4) font-medium text-(--ui-ink-1)">
            <CircleCheck className="size-(--ui-space-16) shrink-0" aria-hidden />
            已提交的回答
          </h4>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{answer}</p>
        </div>
      ) : waiting && (
        <form onSubmit={submit} className="grid min-w-0 gap-(--ui-space-8)">
          <Field
            id={inputId}
            label="回答待拍板问题"
            error={feedback.isError ? (
              <span className="flex items-center gap-(--ui-space-4)">
                <TriangleAlert className="size-(--ui-space-16) shrink-0" aria-hidden />
                回答提交失败，请再试一次
              </span>
            ) : undefined}
          >
            <Control
              kind="textarea"
              className="min-h-[calc(var(--ui-control-h-touch)+var(--ui-space-12))]"
              rows={2}
              value={draft}
              readOnly={feedback.isPending}
              onChange={event => {
                setDraft(event.target.value)
                if (feedback.isError) feedback.reset()
              }}
            />
          </Field>
          <Action type="submit" size="compact" className="justify-self-end" busy={feedback.isPending} disabled={!draft.trim()}>
            按这个重写
          </Action>
        </form>
      )}
    </section>
  )
}

export function PlanCard({ m, task, version, onTaskClick }: {
  m: ResultCardMessage
  task: Task
  version: number
  onTaskClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  // The group task list carries the task state. Only the task detail carries the plan document.
  const detail = useTask(task.id)
  const latest = detail.data?.plan
  const historical = latest != null && latest.version > version
  const current = latest?.version === version ? latest : undefined
  const plan = current?.plan
  const state = detail.data?.state ?? task.state
  const created = !!current?.tasks?.length
  const feedback = current?.feedback?.trim()
  const questions = plan?.questions ?? []
  const answer = questions.length ? feedback : undefined
  const returned = !!feedback
  const pendingApproval = !historical && !created && !returned && state === 'awaiting_approval'
  const waiting = !!plan && pendingApproval && task.state === 'awaiting_approval'
  const risks = plan?.risks?.map(({ risk }) => risk.trim()).filter(Boolean) ?? []
  const planCriteria = [...new Set(plan?.tasks?.flatMap(item => item.criteria ?? []).map(text => text.trim()).filter(Boolean))]
  const criteria = planCriteria.length || !current ? planCriteria
    : (detail.data?.criteria ?? task.criteria ?? []).map(({ text }) => text.trim()).filter(Boolean)
  const count = plan?.tasks?.length
  const summary = plan?.summary?.trim() || m.detail?.trim()
  const taskRoute = { to: '/p/$pid/task/$tid', params: { pid: task.projectId, tid: task.id } } as const
  const unavailable = historical
    ? '这条历史消息仅保留了方案摘要。'
    : detail.isPending ? '正在读取方案详情。'
      : detail.isError ? '方案详情暂时无法读取。' : '任务详情未提供此版本的方案。'
  const status = historical ? '历史方案'
    : created ? '已确认并创建任务'
      : returned ? (answer ? '已交回重写' : '已退回修改')
        : pendingApproval ? '待确认'
          : t(`taskState.${state}`, { defaultValue: '任务未提供方案处理状态' })
  const documentLabel = historical ? '查看最新方案'
    : current ? '查看完整方案文档' : '查看方案任务'

  return (
    <ReportCard>
      <ChatCardText>
        <ChatCardMeta className="min-w-0 justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
            <SourceTaskRef id={task.id} task={task} onClick={onTaskClick} />
            <Pill tone="neutral" className="tabular-nums">v{version}</Pill>
            <Pill tone={created ? 'success' : pendingApproval ? 'warning' : 'neutral'} icon={created ? CircleCheck : pendingApproval ? Hourglass : FileText}>
              {status}
            </Pill>
          </div>
          <Link
            {...taskRoute}
            hash={latest ? 'technical-plan' : undefined}
            className="ms-auto inline-flex min-h-(--ui-control-h-compact) max-w-full items-center gap-1 rounded-sm hover:text-(--ui-ink-1) hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-focus) [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch)"
          >
            {documentLabel} <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          </Link>
        </ChatCardMeta>
        <ChatCardTitle>{task.title?.trim() || '技术方案未提供标题'}</ChatCardTitle>
        <ChatCardBody>
          <dl className="grid gap-(--ui-space-8)">
            <div data-plan-point="change">
              <dt className="inline font-medium text-(--ui-ink-1)">核心改动：</dt>
              <dd className="inline"><InlineMarkdown text={summary || '本版方案未提供改动摘要。'} /></dd>
            </div>
            <div data-plan-point="risk" className={cn(risks.length > 0 && 'flex min-w-0 items-start gap-(--ui-space-4) text-(--ui-warning-ink)')}>
              <dt className={cn('font-medium', risks.length ? 'flex shrink-0 items-center gap-(--ui-space-4)' : 'inline text-(--ui-ink-1)')}>
                {risks.length > 0 && <TriangleAlert className="size-4 shrink-0 text-(--ui-warning)" aria-hidden />}
                风险提示：
              </dt>
              <dd className={risks.length ? 'min-w-0' : 'inline'}>
                {risks.length
                  ? risks.map((risk, index) => <p key={index}><InlineMarkdown text={risk} /></p>)
                  : plan ? '本版方案未列出风险。' : unavailable}
              </dd>
            </div>
            <div data-plan-point="criteria">
              <dt className="inline font-medium text-(--ui-ink-1)">验收标准：</dt>
              {criteria.length > 1
                ? <dd><ul className="list-disc ps-(--ui-space-16)">{criteria.map((item, index) => <li key={index}><InlineMarkdown text={item} /></li>)}</ul></dd>
                : <dd className="inline"><InlineMarkdown text={criteria[0] || (plan ? '本版方案未提供具体的验收条件。' : unavailable)} /></dd>}
            </div>
          </dl>
        </ChatCardBody>
      </ChatCardText>
      {questions.length > 0 && (waiting || answer) && (
        <PlanQuestions key={`${task.id}:${version}`} taskId={task.id} questions={questions} waiting={waiting} answer={answer} />
      )}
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
