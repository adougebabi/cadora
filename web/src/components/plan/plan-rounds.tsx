import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Action, Badge, Text } from '@/components/patterns'
import { InlineMarkdown, Markdown } from '@/components/chat/markdown'
import { MotionFold } from '@/components/common/motion-fold'
import { planChanges } from '@/lib/plan-diff'
import { formatBeijingDateTime } from '@/lib/wait-reason'
import type { PlanAnswer, PlanVersion } from '@/lib/types'
import { cardAnswer } from './answer-drafts'

/** Every round the plan bot wrote: what it asked, how it handled the replies to the version before, and what changed. */
export function PlanRounds({ taskId, version }: { taskId: string; version: PlanVersion }) {
  const answers = version.answers ?? []
  const rounds = [...(version.history ?? []), version]
  const storageKey = `cadora:plan-rounds:${taskId}`
  const [expanded, setExpanded] = useState<number[]>(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]')
      return Array.isArray(saved) ? saved.filter(id => version.history?.some(round => round.version === id)) : []
    } catch {
      return []
    }
  })
  // Restore the last opened body once. Later toggles should leave the reader's scroll position alone.
  const restored = useRef(expanded.at(-1))
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (restored.current == null) return
    list.current?.querySelector(`[data-plan-round="${restored.current}"] [data-motion-fold]`)?.scrollIntoView({ block: 'center' })
  }, [])

  function toggle(id: number) {
    const next = expanded.includes(id) ? expanded.filter(value => value !== id) : [...expanded, id]
    setExpanded(next)
    try {
      if (next.length) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch { /* Storage blocked or full: keep the in-memory selection. */ }
  }

  return (
    <ol ref={list} className="grid min-w-0 gap-(--ui-space-20)">
      {rounds.map((round, i) => (
        <Round key={round.version} round={{ ...round, answers }} previous={rounds[i - 1]} current={round.version === version.version}
          open={expanded.includes(round.version)} onToggle={() => toggle(round.version)} />
      ))}
    </ol>
  )
}

function Round({ round, previous, current, open, onToggle }: {
  round: PlanVersion; previous?: PlanVersion; current: boolean; open: boolean; onToggle: () => void
}) {
  const bodyId = useId()
  const questions = round.plan.questions ?? []
  const notes = roundNotes(round, previous)
  const changes = previous ? planChanges(previous.plan, round.plan) : []
  return (
    <li data-plan-round={round.version} className="grid min-w-0 gap-(--ui-space-12) border-t border-(--ui-border-card) pt-(--ui-space-12) [overflow-wrap:anywhere]">
      <div className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
        <h4 className="font-semibold text-(--ui-ink-1)">第 {round.version} 轮 · 方案 v{round.version}</h4>
        {current && <Badge tone="neutral" icon={false}>当前版本</Badge>}
        <Text kind="meta">{round.created ? formatBeijingDateTime(round.created) : '写成时间未知'}</Text>
      </div>
      <p><InlineMarkdown text={round.plan.summary} /></p>

      <div data-plan-round-questions="" className="grid min-w-0 gap-(--ui-space-4)">
        <Text kind="meta" render={<h5 />}>方案 bot 的提问</Text>
        {questions.length ? (
          <ul className="grid min-w-0 list-disc gap-(--ui-space-8) ps-(--ui-space-20)">
            {questions.map((q, i) => {
              const answer = cardAnswer(round, i + 1)
              return (
                <li key={i}><div className="grid min-w-0">
                  <p><InlineMarkdown text={q.question} /></p>
                  {!!q.options?.length && <Text kind="meta">候选：{q.options.map(o => o.label + (o.recommended ? '（推荐）' : '')).join(' / ')}</Text>}
                  {q.reopen_reason && <Text kind="meta">再次确认的原因：<InlineMarkdown text={q.reopen_reason} /></Text>}
                  <Text kind="meta">{answer ? <>答复：<InlineMarkdown text={answer.text} /></> : '未在本题下答复'}</Text>
                </div></li>
              )
            })}
          </ul>
        ) : <Text kind="meta">这一轮没有提问</Text>}
      </div>

      {previous && (
        <div data-plan-round-notes="" className="grid min-w-0 gap-(--ui-space-4)">
          <Text kind="meta" render={<h5 />}>对 v{previous.version} 的补充说明</Text>
          {notes.length ? (
            <ul className="grid min-w-0 list-disc gap-(--ui-space-8) ps-(--ui-space-20)">
              {notes.map(({ outcome, answer }) => (
                <li key={outcome.answer_id}>
                  <Text kind="meta">{answerSource(answer)}</Text>
                  <Markdown text={answer?.text ?? outcome.text ?? '回复原文未知（记录里没有这条回复）'} />
                  <p>{outcome.adopted
                    ? <>已采纳，落在：<InlineMarkdown text={outcome.applied || '方案没有说明'} /></>
                    : <>未采纳：<InlineMarkdown text={outcome.reason || '方案没有说明原因'} /></>}</p>
                </li>
              ))}
            </ul>
          ) : <Text kind="meta">这一轮没有补充说明</Text>}
        </div>
      )}

      {previous && (
        <div data-plan-round-changes="" className="grid min-w-0 gap-(--ui-space-8)">
          <Text kind="meta" render={<h5 />}>正文相对 v{previous.version} 的改动</Text>
          {changes.length ? changes.map(section => (
            <div key={section.title} className="grid min-w-0 gap-(--ui-space-2)">
              <p className="font-medium">{section.title}</p>
              {section.lines.map((line, i) => line.kind === 'removed'
                ? <p key={i} className="text-muted-foreground">删去：<del>{line.text}</del></p>
                : <p key={i}>新增：<ins className="no-underline">{line.text}</ins></p>)}
            </div>
          )) : <Text kind="meta">正文没有改动</Text>}
        </div>
      )}

      {!current && (
        <div className="grid min-w-0 justify-items-start">
          <Action variant="ghost" size="compact" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
            {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}{open ? '收起' : '查看'} v{round.version} 正文
          </Action>
          <MotionFold id={bodyId} open={open} className="w-full min-w-0">
            <div className="grid min-w-0 gap-(--ui-space-8)">
              <Markdown text={round.plan.approach} />
              <ol className="list-decimal ps-(--ui-space-20)">
                {round.plan.tasks.map(task => <li key={task.title}><InlineMarkdown text={task.title} /></li>)}
              </ol>
            </div>
          </MotionFold>
        </div>
      )}
    </li>
  )
}

/** Each version restates how every reply so far was handled; a round shows the ones it handled first or differently. */
function roundNotes(round: PlanVersion, previous?: PlanVersion) {
  const before = new Map(previous?.plan.answer_outcomes?.map(outcome => [outcome.answer_id, outcome]))
  return (round.plan.answer_outcomes ?? []).filter(outcome => {
    const old = before.get(outcome.answer_id)
    return !old || old.adopted !== outcome.adopted || old.applied !== outcome.applied || old.reason !== outcome.reason
  }).map(outcome => ({ outcome, answer: round.answers?.find(answer => answer.id === outcome.answer_id) }))
}

function answerSource(answer?: PlanAnswer) {
  if (!answer) return '回复来源未知'
  return `v${answer.version} · ${answer.questionText || (answer.messageId ? '聊天回复' : '修改意见')}`
}
