import { Link } from '@tanstack/react-router'
import { Check, ChevronRight, CircleCheck, FileText, Hourglass, TriangleAlert } from 'lucide-react'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Pill } from '@/components/common'
import { Action, Control, Field, Text } from '@/components/patterns'
import { planRejection } from '@/lib/plan-rejection'
import { useFeedback, useTask } from '@/lib/queries'
import type { ResultCardMessage, Task, TechPlan } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardBody, ChatCardMeta, ChatCardText, ChatCardTitle, SourceTaskRef } from './card'
import { InlineMarkdown } from './markdown'

function PlanQuestions({ questions, answer, showRewriteProgress, children }: {
  questions: NonNullable<TechPlan['questions']>
  answer?: string
  showRewriteProgress: boolean
  children: ReactNode
}) {
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-(--ui-space-8) md:gap-(--ui-space-12) md:pt-(--ui-space-4)">
      <h3 id={headingId} className="font-medium text-(--ui-ink-1)">{answer ? '已回答的问题' : '待拍板问题'}</h3>
      <ol className="grid min-w-0 list-decimal gap-(--ui-space-8) ps-(--ui-space-20) [overflow-wrap:anywhere] md:gap-(--ui-space-12)">
        {questions.map(({ question, options }, index) => (
          <li key={index}>
            <p className="font-medium text-(--ui-ink-1)">{question}</p>
            {!!options?.length && (
              <ul className="mt-(--ui-space-4) grid min-w-0 grid-cols-1 list-disc ps-(--ui-space-16) md:gap-(--ui-space-4)">
                {options.map(({ label, detail, recommended }, optionIndex) => (
                  <li key={optionIndex} className="min-w-0">
                    {label}
                    {recommended && (
                      <span className="ms-(--ui-space-8) inline-flex items-center gap-(--ui-space-4) whitespace-nowrap align-middle font-medium text-(length:--ui-text-3)">
                        <Check className="size-(--ui-space-12) shrink-0" aria-hidden />
                        推荐
                      </span>
                    )}
                    {detail && <p className="text-(length:--ui-text-3)">{detail}</p>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {answer ? (
        <div role="status" className="grid min-w-0 gap-(--ui-space-4) rounded-(--ui-radius-control) bg-(--ui-surface-3) p-(--ui-space-12)">
          <h4 className="flex items-center gap-(--ui-space-4) font-medium text-(--ui-ink-1)">
            <CircleCheck className="size-(--ui-space-16) shrink-0" aria-hidden />
            已提交的回答
          </h4>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{answer}</p>
          {showRewriteProgress && (
            <p className="flex items-center gap-(--ui-space-4) text-(length:--ui-text-3)">
              <Hourglass className="size-(--ui-space-16) shrink-0" aria-hidden />
              重写已派发，等待新版方案
            </p>
          )}
        </div>
      ) : children}
    </section>
  )
}

export function PlanCard({ m, task, version, onTaskClick }: {
  m: ResultCardMessage
  task?: Task
  version?: number
  onTaskClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const formId = useId()
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const rewrite = useFeedback()
  // The group task list carries the task state. Only the task detail carries the plan document.
  const detail = useTask(m.taskId)
  const latest = detail.data?.plan
  const historical = latest != null && version != null && latest.version > version
  const current = latest?.version === version ? latest : undefined
  const plan = current?.plan
  const state = detail.data?.state ?? task?.state
  const created = !!current?.tasks?.length
  const feedback = current?.feedback?.trim() ? current.feedback : undefined
  const questions = plan?.questions ?? []
  const rewriting = state === 'ready' || state === 'designing'
  const rejection = current && detail.data && planRejection(detail.data)
  const answer = (rewriting || rejection) && questions.length ? feedback : undefined
  const pendingApproval = !historical && !created && state === 'awaiting_approval'
  const waiting = !!current && pendingApproval
  const approval = current?.approval
  const canApprove = waiting && !!approval && !approval.message && !draft.trim()
  const canAnswer = waiting && questions.length > 0
  const risks = plan?.risks?.map(({ risk }) => risk.trim()).filter(Boolean) ?? []
  const planCriteria = [...new Set(plan?.tasks?.flatMap(item => item.criteria ?? []).map(text => text.trim()).filter(Boolean))]
  const criteria = planCriteria.length || !current ? planCriteria
    : (detail.data?.criteria ?? task?.criteria ?? []).map(({ text }) => text.trim()).filter(Boolean)
  const count = plan?.tasks?.length
  const summary = plan?.summary?.trim() || m.detail?.trim()
  const taskRoute = { to: '/p/$pid/task/$tid', params: { pid: m.conversationId.split(':')[1], tid: m.taskId } } as const
  const unavailable = historical
    ? '这条历史消息仅保留了方案摘要。'
    : version == null ? '方案版本未知，请打开最新方案。'
      : detail.isPending ? '正在读取方案详情。'
      : detail.isError ? '方案详情暂时无法读取。' : '任务详情未提供此版本的方案。'
  const status = historical ? '历史方案'
    : created ? '已确认并创建任务'
      : rejection ? rejection.status
        : rewriting ? (state === 'ready' ? '新版排队中' : '新版撰写中')
          : pendingApproval && !approval ? (detail.isPending ? '正在读取方案' : '审批状态未知')
            : pendingApproval ? approval?.openQuestions ? '待拍板' : approval?.pendingAnswers ? '答复待处理' : '待确认'
              : t(`taskState.${state}`, { defaultValue: '方案处理状态未知，任务未提供此状态' })
  const documentLabel = historical || version == null ? '查看最新方案'
    : current ? '查看完整方案文档' : '查看方案任务'
  const approvalHint = approval?.openQuestions
    ? `还有 ${approval.openQuestions} 个问题待拍板${approval.pendingAnswers ? `，${approval.pendingAnswers} 条答复待处理` : '，请继续答复'}。`
    : approval?.message
  const returnAction = (
    <Action size="compact" render={<Link {...taskRoute} hash="plan-feedback" />} nativeButton={false} role="link" className="justify-self-end">
      退回修改
    </Action>
  )

  function submitAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (version == null || !canAnswer || !draft.trim() || rewrite.isPending) return
    // The card collects one free-form response for the whole version.
    // The feedback endpoint stores it and queues the rewrite in one transaction.
    rewrite.mutate({ taskId: m.taskId, text: draft, plan: { planVersion: version, answers: [] } })
  }

  return (
    <ChatCard className="w-full scroll-my-(--ui-space-8) gap-(--ui-space-8) max-md:px-(--ui-space-16) max-md:py-(--ui-space-8) md:gap-(--ui-space-12)">
      <ChatCardText>
        <ChatCardMeta className="min-w-0 justify-between gap-x-(--ui-space-4) text-(--ui-ink-2)">
          <div className="flex min-w-0 flex-wrap items-center gap-(--ui-space-4)">
            <SourceTaskRef id={m.taskId} task={detail.data ?? task} onClick={onTaskClick} />
            <Pill tone="neutral" className="tabular-nums text-(--ui-ink-2)">{version == null ? '版本未知' : `v${version}`}</Pill>
            <Pill
              tone={created ? 'success' : pendingApproval || rejection ? 'warning' : 'neutral'}
              icon={created ? CircleCheck : rejection ? TriangleAlert : pendingApproval || rewriting ? Hourglass : FileText}
              className={cn(!created && !pendingApproval && !rejection && 'text-(--ui-ink-2)')}
            >
              {status}
            </Pill>
          </div>
          <Link
            {...taskRoute}
            hash={latest ? 'technical-plan' : undefined}
            aria-label={documentLabel}
            className="ms-auto inline-flex min-h-(--ui-control-h-compact) max-w-full items-center gap-(--ui-space-4) rounded-(--ui-radius-control) hover:text-(--ui-ink-1) hover:underline focus-visible:outline-(length:--ui-focus-width) focus-visible:outline-(--ui-focus) [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch)"
          >
            {current ? '方案文档' : documentLabel} <ChevronRight className="size-(--ui-space-16) shrink-0" aria-hidden />
          </Link>
        </ChatCardMeta>
        {rejection && (
          <Text kind="meta" role="status" className="min-w-0 whitespace-pre-wrap text-(--ui-ink-2) [overflow-wrap:anywhere]">
            {rejection.reason}
          </Text>
        )}
        <ChatCardTitle>{(detail.data ?? task)?.title?.trim() || '技术方案'}</ChatCardTitle>
        <ChatCardBody>
          <dl className="grid gap-(--ui-space-4) md:gap-(--ui-space-8)">
            <div data-plan-point="change">
              <dt className="inline font-medium text-(--ui-ink-1)">核心改动：</dt>
              <dd className="inline"><InlineMarkdown text={summary || '本版方案未提供改动摘要。'} /></dd>
            </div>
            <div data-plan-point="risk" className={cn(risks.length > 0 && 'flex min-w-0 items-start gap-(--ui-space-4) text-(--ui-warning-ink)')}>
              <dt className={cn('font-medium', risks.length ? 'flex shrink-0 items-center gap-(--ui-space-4)' : 'inline text-(--ui-ink-1)')}>
                {risks.length > 0 && <TriangleAlert className="size-(--ui-space-16) shrink-0 text-(--ui-warning)" aria-hidden />}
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
      {(canAnswer || answer) && (
        <PlanQuestions questions={questions} answer={answer} showRewriteProgress={rewriting && !rejection}>
          {canAnswer && (
            <form id={formId} onSubmit={submitAnswer} className="grid min-w-0 gap-(--ui-space-4) md:gap-(--ui-space-8)">
              <Field
                id={inputId}
                label="回答待拍板问题"
                error={rewrite.isError ? (
                  <span className="flex items-center gap-(--ui-space-4)">
                    <TriangleAlert className="size-(--ui-space-16) shrink-0" aria-hidden />
                    {rewrite.error?.message || '回答提交失败，请再试一次'}
                  </span>
                ) : undefined}
              >
                <Control
                  kind="textarea"
                  className="box-border w-full min-h-(--ui-control-h-touch)"
                  rows={2}
                  value={draft}
                  readOnly={rewrite.isPending}
                  onChange={event => {
                    setDraft(event.target.value)
                    if (rewrite.isError) rewrite.reset()
                  }}
                />
              </Field>
              {returnAction}
            </form>
          )}
        </PlanQuestions>
      )}
      {rewriting && !rejection && !historical && !answer && (
        <Text kind="meta" role="status" className="text-(--ui-ink-2)">方案 bot {state === 'ready' ? '排队等写新版' : '正在写新版'}，新版完成后会发到这里。</Text>
      )}
      {waiting && (
        <footer data-plan-actions="" className="flex min-w-0 flex-wrap items-center gap-(--ui-space-4) md:gap-(--ui-space-8)">
          <Text kind="meta" className="min-w-0 text-(--ui-ink-2)">
            {canApprove
              ? count == null ? '开发任务数量未知，方案未附任务清单。' : `确认后自动创建 ${count} 个开发任务`
              : draft.trim() ? '请先把填写的答复交给方案 bot。'
                : approvalHint || '审批状态未知，暂未读取到方案审批信息。'}
          </Text>
          <div className="ms-auto flex max-w-full flex-wrap justify-end gap-(--ui-space-8) max-md:ms-0 max-md:basis-full max-md:min-w-0">
            {!canAnswer && returnAction}
            {canAnswer && (draft.trim() || !approval?.pendingAnswers) && (
              <Action type="submit" form={formId} variant="primary" size="compact" busy={rewrite.isPending} disabled={!draft.trim()} className="max-md:shrink-0 max-md:whitespace-nowrap">
                按这个重写
              </Action>
            )}
            {!!approval?.pendingAnswers && !draft.trim() && (
              <Action variant="primary" size="compact" className="max-md:shrink-0 max-md:whitespace-nowrap" render={<Link {...taskRoute} hash="plan-approve" />} nativeButton={false} role="link">
                按答复完善方案
              </Action>
            )}
            {canApprove && (
              <Action variant="primary" size="compact" className="max-md:shrink-0 max-md:whitespace-nowrap" render={<Link {...taskRoute} hash="plan-approve" />} nativeButton={false} role="link">
                确认方案并开任务
              </Action>
            )}
          </div>
        </footer>
      )}
    </ChatCard>
  )
}
