import { Link } from '@tanstack/react-router'
import { ChevronRight, CircleCheck, FileText, Hourglass, TriangleAlert } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Action, Text } from '@/components/patterns'
import { cardAnswer, fromDraft, toDraft, type Draft, type PlanQuestionItem } from '@/components/plan/answer-drafts'
import { PlanAnswerFlow } from '@/components/plan/answer-flow'
import { planRejection } from '@/lib/plan-rejection'
import { useBots, useFeedback, useTask } from '@/lib/queries'
import type { ResultCardMessage, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardBody, ChatCardEyebrow, ChatCardText, ChatCardTitle, SourceTaskRef } from './card'
import { InlineMarkdown } from './markdown'

/** 已回答的问题: the answers given to this version, read back under the card while the rewrite runs. */
function AnsweredQuestions({ questions, texts, showRewriteProgress }: {
  questions: PlanQuestionItem[]
  texts: string[]
  showRewriteProgress: boolean
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} role="status" className="grid min-w-0 gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-surface-3) p-(--ui-space-12)">
      <h3 id={headingId} className="flex items-center gap-(--ui-space-4) font-medium text-(--ui-ink-1)">
        <CircleCheck className="size-(--ui-space-16) shrink-0" aria-hidden />
        已回答的问题
      </h3>
      <ol className="grid min-w-0 list-decimal gap-(--ui-space-4) ps-(--ui-space-20) [overflow-wrap:anywhere]">
        {questions.map(({ question }, index) => (
          <li key={index}>
            <span className="text-(--ui-ink-2)">{question}</span>
            <span className="block whitespace-pre-wrap text-(--ui-ink-1)">{texts[index] || '未回答'}</span>
          </li>
        ))}
      </ol>
      {showRewriteProgress && (
        <p className="flex items-center gap-(--ui-space-4) text-(length:--ui-text-3)">
          <Hourglass className="size-(--ui-space-16) shrink-0" aria-hidden />
          重写已派发，等待新版方案
        </p>
      )}
    </section>
  )
}

function PlanAnswers({ questions, saved, quote, sending, error, onSend }: {
  questions: PlanQuestionItem[]
  saved: string[]
  quote: { author: string; text: string }
  sending: boolean
  error?: ReactNode
  onSend: (texts: string[]) => void
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => questions.map((q, i) => toDraft(q, saved[i])))
  return (
    <PlanAnswerFlow
      questions={questions}
      drafts={drafts}
      onChangeDraft={(index, next) => setDrafts(current => current.map((d, i) => (i === index ? { ...d, ...next } : d)))}
      quote={quote}
      sending={sending}
      error={error}
      onSend={() => onSend(drafts.map(fromDraft))}
    />
  )
}

export function PlanCard({ m, task, version, onTaskClick }: {
  m: ResultCardMessage
  task?: Task
  version?: number
  onTaskClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const rewrite = useFeedback()
  // The group task list carries the task state. Only the task detail carries the plan document.
  const detail = useTask(m.taskId)
  const bots = useBots(m.conversationId.split(':')[1])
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
  const saved = questions.map((_, i) => (current ? cardAnswer(current, i + 1)?.text ?? '' : ''))
  const answeredTexts = saved.some(text => text.trim()) ? saved : feedback ? [feedback] : []
  const answer = (rewriting || rejection) && questions.length && answeredTexts.length ? answeredTexts : undefined
  const pendingApproval = !historical && !created && state === 'awaiting_approval'
  const waiting = !!current && pendingApproval
  const approval = current?.approval
  const canApprove = waiting && !!approval && !approval.message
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

  const author = m.author.startsWith('bot:') ? bots.data?.find(b => b.id === m.author.slice(4))?.name : undefined
  function sendAnswers(texts: string[]) {
    if (version == null || !canAnswer || rewrite.isPending) return
    // The answers go in as this version's card answers; the feedback endpoint saves them and
    // queues the rewrite in one transaction (按答复完善方案).
    rewrite.mutate({ taskId: m.taskId, text: '', plan: { planVersion: version, answers: texts.map((text, i) => ({ question: i + 1, text })), refine: true } })
  }

  return (
    <ChatCard className="w-full scroll-my-(--ui-space-8) gap-(--ui-space-8) max-md:px-(--ui-space-16) max-md:py-(--ui-space-8) md:gap-(--ui-space-12)">
      <ChatCardText>
        <div className="flex min-w-0 items-center gap-(--ui-space-8)">
          <ChatCardEyebrow icon={created ? CircleCheck : rejection ? TriangleAlert : FileText} tone={created ? 'success' : rejection ? 'warning' : 'primary'}>
            <SourceTaskRef id={m.taskId} task={detail.data ?? task} onClick={onTaskClick} />
            {' · '}{version == null ? '版本未知' : `v${version}`} · {status}
          </ChatCardEyebrow>
          <Link
            {...taskRoute}
            hash={latest ? 'technical-plan' : undefined}
            aria-label={documentLabel}
            className="ms-auto inline-flex min-h-(--ui-control-h-compact) max-w-full items-center gap-(--ui-space-4) rounded-(--ui-radius-control) hover:text-(--ui-ink-1) hover:underline focus-visible:outline-(length:--ui-focus-width) focus-visible:outline-(--ui-focus) [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch)"
          >
            {current ? '方案文档' : documentLabel} <ChevronRight className="size-(--ui-space-16) shrink-0" aria-hidden />
          </Link>
        </div>
        {rejection && (
          <Text kind="meta" role="status" className="min-w-0 whitespace-pre-wrap text-(--ui-ink-2) [overflow-wrap:anywhere]">
            {rejection.reason}
          </Text>
        )}
        <ChatCardTitle>{(detail.data ?? task)?.title?.trim() || '技术方案'}</ChatCardTitle>
        {/* Cadora Iris: only a plan waiting on you shows its full summary; settled versions are short cards. */}
        {!waiting && (
          <ChatCardBody data-plan-short="">
            {historical ? `这一版已被 v${latest?.version} 取代。`
              : created ? `已按这一版创建 ${current?.tasks?.join('、')}。`
                : rejection ? null
                  : rewriting ? (answer ? '答复已交给方案 bot，新版写好后会发到这里。' : `方案 bot ${state === 'ready' ? '排队等写新版' : '正在写新版'}。`)
                    : summary || unavailable}
          </ChatCardBody>
        )}
        {waiting && <ChatCardBody>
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
        </ChatCardBody>}
      </ChatCardText>
      {canAnswer && current && (
        <PlanAnswers
          key={`${m.taskId}:${version}`}
          questions={questions}
          saved={saved}
          quote={{ author: author || '方案 bot', text: `${(detail.data ?? task)?.title?.trim() || '技术方案'} · v${version} 待拍板的 ${questions.length} 个问题` }}
          sending={rewrite.isPending}
          error={rewrite.isError ? (
            <p role="alert" className="flex items-center gap-(--ui-space-4) text-(length:--ui-text-3) text-(--ui-danger-text)">
              <TriangleAlert className="size-(--ui-space-16) shrink-0" aria-hidden />
              {rewrite.error?.message || '答复发送失败，请再试一次'}
            </p>
          ) : undefined}
          onSend={sendAnswers}
        />
      )}
      {answer && <AnsweredQuestions questions={answer.length === questions.length ? questions : [{ question: '答复' }]} texts={answer} showRewriteProgress={rewriting && !rejection} />}

      {waiting && (!canAnswer || canApprove) && (
        <footer data-plan-actions="" className="flex min-w-0 flex-wrap items-center gap-(--ui-space-4) md:gap-(--ui-space-8)">
          <Text kind="meta" className="min-w-0 text-(--ui-ink-2)">
            {canApprove
              ? count == null ? '开发任务数量未知，方案未附任务清单。' : `确认后自动创建 ${count} 个开发任务`
              : approvalHint || '审批状态未知，暂未读取到方案审批信息。'}
          </Text>
          <div className="ms-auto flex max-w-full flex-wrap justify-end gap-(--ui-space-8)">
            {!canAnswer && returnAction}
            {!!approval?.pendingAnswers && !canAnswer && (
              <Action variant="primary" size="compact" render={<Link {...taskRoute} hash="plan-approve" />} nativeButton={false} role="link">
                按答复完善方案
              </Action>
            )}
            {canApprove && (
              <Action variant="primary" size="compact" render={<Link {...taskRoute} hash="plan-approve" />} nativeButton={false} role="link">
                确认方案并开任务
              </Action>
            )}
          </div>
        </footer>
      )}
    </ChatCard>
  )
}
