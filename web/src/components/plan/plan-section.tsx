import { useEffect, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Pill, Section } from '@/components/common'
import { useFeedback, useTaskAction } from '@/lib/queries'
import type { Task } from '@/lib/types'

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
      {children}
    </div>
  )
}

const levelTone = { high: 'destructive', medium: 'warning', low: 'neutral' } as const

export function PlanSection({ task }: { task: Task }) {
  const act = useTaskAction()
  const feedback = useFeedback()
  const [note, setNote] = useState('')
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
  if (!v) {
    return <Section title="技术方案">{why}<p className="text-sm text-muted-foreground">方案 bot 还在写，写好后会在这里显示并发卡片给你确认。</p></Section>
  }
  const p = v.plan
  const waiting = task.state === 'awaiting_approval'
  const meta = [`v${v.version}`, v.model, v.effort, v.costUSD ? `$${v.costUSD.toFixed(2)}` : ''].filter(Boolean).join(' · ')
  const revise = () => feedback.mutate({ taskId: task.id, text: note }, { onSuccess: () => { setNote(''); toast('已交给方案 bot 重写') }, onError: e => toast.error(e.message) })
  const approve = () => act.mutate({ taskId: task.id, action: 'approve' }, { onSuccess: () => toast.success('已按方案建开发任务'), onError: e => toast.error(e.message) })
  return (
    <Section title="技术方案">
      <div id="technical-plan" className="space-y-4 rounded-2xl border bg-card p-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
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
              <li key={r.risk} className="flex gap-2">
                <Pill tone={levelTone[r.level as keyof typeof levelTone] ?? 'neutral'}>{r.level}</Pill>
                <span>{r.risk}{r.mitigation && <span className="text-muted-foreground"> — {r.mitigation}</span>}</span>
              </li>
            ))}</ul>
          </Block>
        )}
        <Block title={`拆成 ${p.tasks.length} 个开发任务`}>
          <ol className="space-y-2">
            {p.tasks.map((x, i) => (
              <li key={x.title} className="rounded-lg bg-muted/50 px-3 py-2">
                <p className="font-medium">{i + 1}. {x.title}{x.size && <span className="ms-2 text-xs text-muted-foreground">{x.size}</span>}</p>
                {!!x.deps?.length && <p className="text-xs text-muted-foreground">先做：{x.deps.join('、')}</p>}
                <ul className="mt-1 list-disc ps-5 text-[13px]">
                  {x.criteria.map((c, j) => (
                    <li key={c}>{c}{x.checks?.some(k => k.criterion === j + 1)
                      ? <span className="ms-1 text-success">· 有检查</span>
                      : <span className="ms-1 text-warning">· 无检查</span>}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </Block>
        {!!p.questions?.length && (
          <Block title="需要你拍板">
            <ul className="space-y-1">{p.questions.map(q => (
              <li key={q.question}>{q.question}{q.options?.length ? '：' + q.options.map(o => o.label + (o.recommended ? '（推荐）' : '')).join(' / ') : ''}</li>
            ))}</ul>
          </Block>
        )}
        {!!v.tasks?.length && <p className="text-[13px] text-muted-foreground">已按这一版建了 {v.tasks.join('、')}</p>}
        {waiting && (
          <div className="space-y-2 border-t pt-3">
            <Textarea id="plan-feedback" value={note} onChange={e => setNote(e.target.value)} placeholder="要改的地方（写了再点「按意见重写」）" rows={2} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={!note.trim() || feedback.isPending} onClick={revise}>按意见重写</Button>
              <Button id="plan-approve" disabled={act.isPending} onClick={approve}>按方案建任务</Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  )
}
