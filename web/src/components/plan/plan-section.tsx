import { useEffect, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ActionRow, Badge, Card, Control, Field, Inset, ListRow, Text } from '@/components/patterns'
import { useFeedback, useTaskAction } from '@/lib/queries'
import type { PlanVersion, Task } from '@/lib/types'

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
  const hash = useLocation({ select: location => location.hash })
  const v = task.plan
  useEffect(() => {
    if (task.kind !== 'plan' || !v || !['technical-plan', 'plan-feedback', 'plan-approve'].includes(hash)) return
    const target = document.getElementById(hash)
    target?.scrollIntoView({ block: 'center' })
    if (hash === 'plan-feedback') target?.focus({ preventScroll: true })
  }, [hash, task.kind, v])
  if (task.kind !== 'plan') return null
  const why = task.designReason && <p className="text-[13px] text-muted-foreground">为什么先出方案：{task.designReason}</p>
  const heading = <span role="heading" aria-level={2}>技术方案</span>
  if (!v) {
    return <Card as="section" width="wide" heading={heading}>{why}<p>方案 bot 还在写，写好后会在这里显示并发卡片给你确认。</p></Card>
  }
  const p = v.plan
  const waiting = task.state === 'awaiting_approval'
  const meta = [`v${v.version}`, v.model, v.effort, v.costUSD ? `$${v.costUSD.toFixed(2)}` : ''].filter(Boolean).join(' · ')
  return (
    <Card as="section" width="wide" heading={heading} id="technical-plan">
      <div className="space-y-1">
        {why}
        <p className="text-xs text-muted-foreground">{meta}</p>
        <p className="text-[15px] font-medium">{p.summary}</p>
      </div>
      {(p.goal || !!p.non_goals?.length) && (
        <Block title="目标与不做的">
          {p.goal && <p>{p.goal}</p>}
          {!!p.non_goals?.length && <ul className="list-disc ps-5 text-muted-foreground">{p.non_goals.map(x => <li key={x}>不做：{x}</li>)}</ul>}
        </Block>
      )}
      <Block title="方案"><p className="whitespace-pre-wrap">{p.approach}</p></Block>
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
          <ul className="space-y-1 font-mono text-[13px]">{p.api.map(a => <li key={`${a.method}${a.path}`}>{a.change} {a.method} {a.path}{a.detail && <span className="font-sans text-muted-foreground"> — {a.detail}</span>}</li>)}</ul>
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
                <ul className="mt-1 list-disc ps-5 text-[13px]">
                  {x.criteria.map((c, j) => (
                    <li key={c}>{c}{x.checks?.some(k => k.criterion === j + 1)
                      ? <span className="ms-1 text-success-ink">· 有检查</span>
                      : <span className="ms-1 text-warning-ink">· 无检查</span>}</li>
                  ))}
                </ul>
              </div>
            </ListRow>
          ))}
        </ol>
      </Block>
      {!waiting && !!p.questions?.length && (
        <Block title="需要你拍板">
          <ul className="space-y-1">{p.questions.map(q => (
            <li key={q.question}>{q.question}{q.options?.length ? '：' + q.options.map(o => o.label + (o.recommended ? '（推荐）' : '')).join(' / ') : ''}</li>
          ))}</ul>
        </Block>
      )}
      {!!v.tasks?.length && <p className="text-[13px] text-muted-foreground">已按这一版建了 {v.tasks.join('、')}</p>}
      {waiting && <PlanRewriteForm key={`${task.id}:${v.version}`} taskId={task.id} version={v} act={act} />}
    </Card>
  )
}

function PlanRewriteForm({ taskId, version, act }: {
  taskId: string
  version: PlanVersion
  act: ReturnType<typeof useTaskAction>
}) {
  const feedback = useFeedback()
  const [note, setNote] = useState('')
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const revise = () => feedback.mutate({
    taskId,
    text: note,
    plan: {
      planVersion: version.version,
      answers: Object.entries(answers).flatMap(([question, text]) => text.trim() ? [{ question: Number(question), text }] : []),
    },
  }, { onSuccess: () => toast('已交给方案 bot 重写'), onError: e => toast.error(e.message) })
  const approve = () => act.mutate({ taskId, action: 'approve' }, {
    onSuccess: () => toast.success('已按方案建开发任务'),
    onError: e => toast.error(e.message),
  })
  return (
    <div className="grid min-w-0 gap-4">
      {!!version.plan.questions?.length && (
        <Block title="需要你拍板">
          {version.plan.questions.map((q, i) => {
            const question = i + 1
            return (
              <Field key={question} id={`plan-answer-${question}`} label={q.question}
                hint={q.options?.map(o => o.label + (o.recommended ? '（推荐）' : '')).join(' / ')}>
                <Control kind="textarea" rows={2} value={answers[question] ?? ''} onChange={e => {
                  const text = e.target.value
                  setAnswers(current => ({ ...current, [question]: text }))
                }} />
              </Field>
            )
          })}
        </Block>
      )}
      <Field id="plan-feedback" label="修改意见（选填）">
        <Control kind="textarea" value={note} onChange={e => setNote(e.target.value)} rows={2} />
      </Field>
      <ActionRow
        others={[{ children: '退回修改', disabled: act.isPending, busy: feedback.isPending, onClick: revise }]}
        primary={{ id: 'plan-approve', children: '按方案开工', disabled: feedback.isPending, busy: act.isPending, onClick: approve }}
      />
    </div>
  )
}
