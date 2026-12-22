import { useEffect, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { CircleCheck, CircleHelp, Hourglass, PencilLine, TriangleAlert } from 'lucide-react'
import { Action, ActionRow, Badge, Card, Control, Field, Inset, ListRow, SelectionCardGroup, Text } from '@/components/patterns'
import { planRejection } from '@/lib/plan-rejection'
import { useFeedback, useSavePlanAnswers, useTaskAction } from '@/lib/queries'
import type { PlanVersion, Task, TechPlan } from '@/lib/types'

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Inset className="grid gap-2">
      <Text kind="meta" render={<h3 />}>{title}</Text>
      {children}
    </Inset>
  )
}

const levelTone = { high: 'danger', medium: 'warning', low: 'neutral' } as const

export function PlanSection({ task }: { task: Task }) {
  const act = useTaskAction()
  const { t } = useTranslation()
  const hash = useLocation({ select: location => location.hash })
  const v = task.plan
  useEffect(() => {
    if (task.kind !== 'plan' || !['technical-plan', 'plan-feedback', 'plan-approve'].includes(hash)) return
    const target = document.getElementById(hash) ?? document.getElementById('technical-plan')
    target?.scrollIntoView({ block: 'center' })
    if (hash === 'plan-feedback') target?.focus({ preventScroll: true })
  }, [hash, task.kind, v])
  if (task.kind !== 'plan') return null
  const why = task.designReason && <p className="text-(length:--ui-text-tab) text-muted-foreground">为什么先出方案：{task.designReason}</p>
  const heading = <span role="heading" aria-level={2}>技术方案</span>
  const rejection = planRejection(task)
  const rejectionNotice = rejection && (
    <div role="status" className="grid min-w-0 justify-items-start gap-(--ui-space-4)">
      <Badge tone="warning" icon={<TriangleAlert />}>{rejection.status}</Badge>
      <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{rejection.reason}</p>
    </div>
  )
  if (!v) {
    const firstStatus = task.state === 'ready' ? '排队等方案 bot 写首版'
      : task.state === 'designing' ? '方案 bot 正在写首版'
        : task.state === 'parked' || task.state === 'paused' ? '首版方案已暂停'
          : t(`taskState.${task.state}`, { defaultValue: '方案处理状态未知，任务未提供此状态' })
    return (
      <Card as="section" width="wide" heading={heading} id="technical-plan">
        {why}
        {rejectionNotice ?? <p role="status">{firstStatus}</p>}
      </Card>
    )
  }
  const p = v.plan
  const waiting = task.state === 'awaiting_approval'
  const rewriting = task.state === 'ready' || task.state === 'designing'
  const meta = [`v${v.version}`, v.model, v.effort, v.costUSD == null ? '费用未知（运行未提供）' : `$${v.costUSD.toFixed(2)}`].filter(Boolean).join(' · ')
  return (
    <Card as="section" width="wide" heading={heading} id="technical-plan">
      <div className="space-y-1">
        {why}
        <p className="text-xs text-muted-foreground">{meta}</p>
        {rejectionNotice}
        {rewriting && !rejection && (
          <p id="plan-rewriting" role="status" className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge tone="running" icon={<Hourglass />}>等待新版 v{v.version + 1}</Badge>
            <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
              v{v.version} 的答复已交给方案 bot，{task.state === 'designing' ? '正在写新版' : '排队等写新版'}；下面保留本版逐题答复
            </span>
          </p>
        )}
        <p className="text-(length:--ui-text-2) font-medium">{p.summary}</p>
      </div>
      {(p.goal || !!p.non_goals?.length) && (
        <Block title="目标与不做的">
          {p.goal && <p>{p.goal}</p>}
          {!!p.non_goals?.length && <ul className="list-disc ps-5 text-muted-foreground">{p.non_goals.map(x => <li key={x}>不做：{x}</li>)}</ul>}
        </Block>
      )}
      <Block title="方案"><p className="whitespace-pre-wrap">{p.approach}</p></Block>
      {!!p.resolved_questions?.length && (
        <Block title="已确认的决定">
          <ul className="grid gap-2">
            {p.resolved_questions.map(q => (
              <li key={q.refs.join(',')} className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                <p className="font-medium">{q.question}</p>
                <p className="whitespace-pre-wrap">答复：{q.answer}</p>
                <Text kind="meta">{q.adopted ? `落在：${q.applied || '方案没有说明'}` : `未采纳：${q.reason ?? ''}`}</Text>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {p.answer_outcomes?.some(answer => answer.adopted === false) && (
        <Block title="未采纳的回答">
          <ul className="grid gap-2">
            {p.answer_outcomes.filter(answer => answer.adopted === false).map(answer => (
              <li key={answer.answer_id} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                <p>{answer.text}</p>
                <p className="text-muted-foreground">{answer.reason}</p>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {!!p.alternatives?.length && (
        <Block title="考虑过的备选">
          <ul className="space-y-1">{p.alternatives.map(a => <li key={a.title}><span className="font-medium">{a.title}</span>：<span className="text-muted-foreground">{a.why_not}</span></li>)}</ul>
        </Block>
      )}
      {!!p.api?.length && (
        <Block title="接口变更">
          <ul className="space-y-1 font-mono text-(length:--ui-text-tab)">{p.api.map(a => <li key={`${a.method}${a.path}`}>{a.change} {a.method} {a.path}{a.detail && <span className="font-sans text-muted-foreground"> — {a.detail}</span>}</li>)}</ul>
        </Block>
      )}
      {!!p.data?.length && (
        <Block title="数据变更">
          <ul className="space-y-1">{p.data.map(d => <li key={d.entity}><span className="font-medium">{d.entity}</span>：{d.change}{d.migration && <>；迁移：{d.migration}</>}{d.rollback && <>；回滚：{d.rollback}</>}</li>)}</ul>
        </Block>
      )}
      {!!p.risks?.length && (
        <Block title="风险">
          <ul className="space-y-1">{p.risks.map(r => (
            <ListRow as="li" key={r.risk} leading={<Badge tone={levelTone[r.level as keyof typeof levelTone] ?? 'neutral'}>{r.level}</Badge>}>
              <span className="min-w-0 flex-1">{r.risk}{r.mitigation && <span className="text-muted-foreground"> — {r.mitigation}</span>}</span>
            </ListRow>
          ))}</ul>
        </Block>
      )}
      <Block title={`拆成 ${p.tasks.length} 个开发任务`}>
        <ol className="space-y-2">
          {p.tasks.map((x, i) => (
            <ListRow as="li" key={x.title}>
              <div className="w-full min-w-0">
                <p className="font-medium">{i + 1}. {x.title}{x.size && <span className="ms-2 text-xs text-muted-foreground">{x.size}</span>}</p>
                {!!x.deps?.length && <p className="text-xs text-muted-foreground">先做：{x.deps.join('、')}</p>}
                <ul className="mt-1 list-disc ps-5 text-(length:--ui-text-tab)">
                  {x.criteria.map((c, j) => {
                    const checks = x.checks?.filter(check => check.criterion === j + 1) ?? []
                    const manual = checks.flatMap(check => check.manual ? [check.manual] : [])
                    const machine = checks.some(check => check.run || check.url)
                    return (
                      <li key={c} className="[overflow-wrap:anywhere]">{c}
                        {machine && <span className="ms-1 text-success-ink">· 有检查</span>}
                        {!machine && !manual.length && <span className="ms-1 text-warning-ink">· 无检查</span>}
                        {manual.map((text, i) => <p key={i} className="text-muted-foreground">人工判断：{text}</p>)}
                      </li>
                    )
                  })}
                </ul>
              </div>
            </ListRow>
          ))}
        </ol>
      </Block>
      {!waiting && !!p.questions?.length && (
        <Block title="需要你拍板">
          <ul className="grid gap-3">{p.questions.map((q, i) => {
            const answer = cardAnswer(v, i + 1)
            return (
              <li key={i} className="grid min-w-0 gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{q.question}</span>
                  <AnswerState state={answer ? 'saved' : 'open'} waiting={false} />
                </div>
                {!!q.options?.length && <Text kind="meta">{optionLine(q)}</Text>}
                {q.reopen_reason && <Text kind="meta">再次确认的原因：{q.reopen_reason}</Text>}
                {answer && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">答复：{answer.text}</p>}
              </li>
            )
          })}</ul>
        </Block>
      )}
      {!waiting && <OtherAnswers version={v} />}
      {!!v.tasks?.length && <p className="text-(length:--ui-text-tab) text-muted-foreground">已按这一版建了 {v.tasks.join('、')}</p>}
      {waiting && <PlanRewriteForm key={`${task.id}:${v.version}`} taskId={task.id} version={v} act={act} />}
    </Card>
  )
}

type PlanQuestionItem = NonNullable<TechPlan['questions']>[number]
type Draft = { choice: string; note: string }
type AnswerStateKind = 'saved' | 'unsaved' | 'open'

const optionLine = (q: PlanQuestionItem) => q.options?.map(o => o.label + (o.recommended ? '（推荐）' : '')).join(' / ') ?? ''

/** The answer typed under a question of this version (question is 1-based). */
function cardAnswer(v: PlanVersion, question: number) {
  return v.answers?.findLast(a => a.version === v.version && a.question === question && !a.messageId)
}

/** A saved answer that starts with an option's label reads back as that option plus the rest as a note. */
function toDraft(q: PlanQuestionItem, text = ''): Draft {
  for (const o of q.options ?? []) {
    if (text === o.label) return { choice: o.label, note: '' }
    if (text.startsWith(o.label + '：')) return { choice: o.label, note: text.slice(o.label.length + 1) }
  }
  return { choice: '', note: text }
}

const fromDraft = ({ choice, note }: Draft) => choice ? (note.trim() ? `${choice}：${note}` : choice) : note

function AnswerState({ state, waiting }: { state: AnswerStateKind; waiting: boolean }) {
  if (state === 'saved') return <Badge tone="neutral" icon={<CircleCheck />}>已答复</Badge>
  if (state === 'unsaved') return <Badge tone="warning" icon={<PencilLine />}>未保存</Badge>
  return waiting ? <Badge tone="warning" icon={<CircleHelp />}>待你回答</Badge> : <Badge tone="neutral" icon={<CircleHelp />}>未答复</Badge>
}

/** Chat replies and notes on this version, and every answer given to earlier versions. */
function OtherAnswers({ version }: { version: PlanVersion }) {
  const answers = version.answers ?? []
  const loose = answers.filter(a => a.version === version.version && (a.question === 0 || !!a.messageId))
  const earlier = answers.filter(a => a.version < version.version)
  return (
    <>
      {!!loose.length && (
        <Block title="本版收到的其他回复">
          <ul className="grid gap-2">{loose.map(a => (
            <li key={a.id} className="grid min-w-0 gap-1">
              <Text kind="meta">{a.messageId ? '聊天回复' : '修改意见'}</Text>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{a.text}</p>
            </li>
          ))}</ul>
        </Block>
      )}
      {!!earlier.length && (
        <Block title="早前版本的答复">
          <ul className="grid gap-2">{earlier.map(a => (
            <li key={a.id} className="grid min-w-0 gap-1">
              <Text kind="meta">v{a.version} · {a.questionText || (a.messageId ? '聊天回复' : '修改意见')}</Text>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{a.text}</p>
            </li>
          ))}</ul>
        </Block>
      )}
    </>
  )
}

function PlanRewriteForm({ taskId, version, act }: {
  taskId: string
  version: PlanVersion
  act: ReturnType<typeof useTaskAction>
}) {
  const feedback = useFeedback()
  const save = useSavePlanAnswers()
  const questions = version.plan.questions ?? []
  const saved = questions.map((_, i) => cardAnswer(version, i + 1)?.text ?? '')
  const [note, setNote] = useState('')
  const [drafts, setDrafts] = useState<Draft[]>(() => questions.map((q, i) => toDraft(q, saved[i])))
  const texts = drafts.map(fromDraft)
  const states: AnswerStateKind[] = texts.map((text, i) => text.trim() !== saved[i].trim() ? 'unsaved' : saved[i].trim() ? 'saved' : 'open')
  const open = texts.filter(text => !text.trim()).length
  const dirty = states.includes('unsaved')
  const answered = texts.filter(text => text.trim()).length
  const pendingOutsideForm = (version.approval?.pendingAnswers ?? 0) > saved.filter(text => text.trim()).length
  const canRefine = answered > 0 || pendingOutsideForm
  const canApprove = !!version.approval && !version.approval.message && !note.trim() && !dirty
  // Sent once: the page refreshes into the waiting state; until it does, a second click must not resend.
  const [sent, setSent] = useState(false)
  const busy = sent || feedback.isPending || save.isPending || act.isPending
  const setDraft = (i: number, next: Partial<Draft>) => setDrafts(current => current.map((d, j) => j === i ? { ...d, ...next } : d))
  const payload = {
    planVersion: version.version,
    answers: texts.map((text, i) => ({ question: i + 1, text })),
  }
  const saveAnswers = () => save.mutate({ taskId, plan: payload }, {
    onSuccess: () => toast.success(open ? `答复已保存，还有 ${open} 个问题待回答` : '答复已保存'),
    onError: e => toast.error(e.message),
  })
  const revise = () => feedback.mutate({ taskId, text: note, plan: payload }, {
    onSuccess: () => { setSent(true); toast('已交给方案 bot 重写') },
    onError: e => toast.error(e.message),
  })
  const refine = () => feedback.mutate({ taskId, text: note, plan: { ...payload, refine: true } }, {
    onSuccess: () => { setSent(true); toast.success(`答复已交给方案 bot，正在等待新版 v${version.version + 1}`) },
    onError: e => toast.error(e.message),
  })
  const approve = () => act.mutate({ taskId, action: 'approve', planVersion: version.version, echo: false }, {
    onSuccess: () => toast.success('已按方案建开发任务'),
    onError: e => toast.error(e.message),
  })
  return (
    <div className="grid min-w-0 gap-4">
      {!!questions.length && (
        <Block title="需要你拍板">
          <p id="plan-answer-progress" aria-live="polite">
            {open ? `已答 ${questions.length - open} / ${questions.length} 题，还有 ${open} 题待你回答` : `${questions.length} 题都已答复`}
          </p>
          <ol className="grid gap-4">
            {questions.map((q, i) => {
              const question = i + 1
              const labelId = `plan-answer-${question}-label`
              return (
                <li key={question} className="grid min-w-0 gap-2" data-plan-question={question}>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span id={labelId} className="min-w-0 font-medium [overflow-wrap:anywhere]">{question}. {q.question}</span>
                    <AnswerState state={states[i]} waiting />
                  </div>
                  {q.reopen_reason && <Text kind="meta">再次确认的原因：{q.reopen_reason}</Text>}
                  {!!q.options?.length && (
                    <SelectionCardGroup
                      labelId={labelId}
                      value={drafts[i].choice}
                      onChange={choice => setDraft(i, { choice })}
                      options={q.options.map(o => ({
                        value: o.label,
                        title: o.recommended ? `${o.label}（推荐）` : o.label,
                        description: o.detail || undefined,
                      }))}
                    />
                  )}
                  <Field id={`plan-answer-${question}`} label={q.options?.length ? '补充说明或另填答复（选填）' : '你的答复'}>
                    <Control kind="textarea" rows={2} value={drafts[i].note} onChange={e => setDraft(i, { note: e.target.value })} />
                  </Field>
                  {!!drafts[i].choice && (
                    <div>
                      <Action variant="ghost" size="compact" onClick={() => setDraft(i, { choice: '' })}>清除所选「{drafts[i].choice}」</Action>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </Block>
      )}
      <OtherAnswers version={version} />
      <Field id="plan-feedback" label="修改意见（选填）">
        <Control kind="textarea" value={note} onChange={e => setNote(e.target.value)} rows={2} />
      </Field>
      <div id="plan-approve" className="grid min-w-0 gap-2">
        {!canApprove && (
          <Text kind="meta" role="status">
            {(dirty && canRefine ? '请把填写的答复交给方案 bot 完善方案。' : version.approval?.message) || (version.approval
              ? '请先把填写的修改意见交给方案 bot。'
              : '审批状态未知，暂未读取到方案审批信息。')}
          </Text>
        )}
        <ActionRow
          others={[
            ...(questions.length ? [{ children: '保存答复', disabled: !dirty || busy, busy: save.isPending, onClick: saveAnswers }] : []),
            { children: '退回修改', disabled: busy, busy: feedback.isPending && !feedback.variables?.plan?.refine, onClick: revise },
            ...(!canRefine && questions.length ? [{ children: '按答复完善方案', disabled: true }] : []),
          ]}
          primary={canApprove
            ? { children: '按方案开工', disabled: busy, busy: act.isPending, onClick: approve }
            : canRefine ? {
              id: 'plan-refine',
              children: '按答复完善方案',
              disabled: busy,
              busy: feedback.isPending && !!feedback.variables?.plan?.refine,
              onClick: refine,
            } : undefined}
        />
      </div>
    </div>
  )
}
