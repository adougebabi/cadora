import { compactCards } from '@/components/chat/presentation'
import { Check } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Action, Badge, Control } from '@/components/patterns'
import { fromDraft, type Draft, type PlanQuestionItem } from './answer-drafts'
import { cn } from '@/lib/utils'
import { InlineMarkdown } from '@/components/chat/markdown'

/**
 * Cadora Iris 逐题答复 (K 04) and 预览答复 (K 05): one question at a time with the earlier answers
 * folded above it, then a preview of the whole reply before it is sent. Chat plan cards and the
 * task detail both answer plan questions through this flow.
 */
export function PlanAnswerFlow({ fromChat = false, questions, drafts, onChangeDraft, quote, onSend, sending, sendLabel = '发送答复', error, footnote }: {
  fromChat?: boolean
  questions: PlanQuestionItem[]
  drafts: Draft[]
  onChangeDraft: (index: number, next: Partial<Draft>) => void
  /** Who asked, and what: shown at the top of the preview. */
  quote?: { author: string; text: string }
  /** Without it the preview has no send button (nothing can be sent right now). */
  onSend?: () => void
  sending?: boolean
  sendLabel?: string
  error?: ReactNode
  footnote?: ReactNode
}) {
  const headingId = useId()
  const total = questions.length
  const inChat = compactCards && fromChat
  const texts = drafts.map(fromDraft)
  const firstOpen = texts.findIndex(text => !text)
  const [phase, setPhase] = useState<'asking' | 'preview'>(() => (firstOpen < 0 ? 'preview' : 'asking'))
  const [step, setStep] = useState(() => (firstOpen < 0 ? 0 : firstOpen))
  // 「其他」 is picked locally: the draft only knows there is no option chosen.
  const [other, setOther] = useState<boolean[]>(() => drafts.map((d, i) => !d.choice && !!d.note.trim() && !!questions[i]?.options?.length))
  const timer = useRef<number | null>(null)
  const clearTimer = () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null } }
  useEffect(() => clearTimer, [])
  const at = Math.min(step, total - 1)
  const question = questions[at]
  const draft = drafts[at]
  const answered = !!texts[at]

  const go = (next: number) => { clearTimer(); setStep(next) }
  const forward = () => { clearTimer(); if (at < total - 1) setStep(at + 1); else setPhase('preview') }
  const pick = (choice: string) => {
    clearTimer()
    setOther(current => current.map((v, i) => i === at ? false : v))
    onChangeDraft(at, { choice, note: '' })
    if (at < total - 1) timer.current = window.setTimeout(() => setStep(at + 1), 150)
  }
  const pickOther = () => {
    clearTimer()
    setOther(current => current.map((v, i) => i === at ? true : v))
    onChangeDraft(at, { choice: '' })
  }
  const edit = (index: number) => { clearTimer(); setPhase('asking'); setStep(index) }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (phase !== 'asking') return
    const tag = (event.target as HTMLElement | null)?.tagName
    if (tag === 'TEXTAREA' || tag === 'INPUT') return
    const option = /^[1-9]$/.test(event.key) ? question?.options?.[Number(event.key) - 1] : undefined
    if (option) { event.preventDefault(); pick(option.label) }
  }

  const header = (title: string, count: string) => (
    <div className="flex min-w-0 items-center justify-between gap-(--ui-space-8)">
      <h3 id={headingId} className="font-semibold text-(--ui-ink-1)">{title}</h3>
      <span className="text-(length:--ui-text-3) text-(--ui-ink-3) tabular-nums" aria-live="polite">{count}</span>
    </div>
  )

  if (phase === 'preview') {
    return (
      <section data-plan-answer="preview" aria-labelledby={headingId} className="iris-answer grid min-w-0 gap-(--ui-space-12)">
        {header('预览答复', inChat ? ('已答 '+texts.filter(Boolean).length+' / '+total) : `${total} / ${total}`)}
        <div className="grid min-w-0 gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-surface-3) p-(--ui-space-12)">
          {quote && (
            <blockquote className="grid min-w-0 gap-(--ui-space-2) border-s-2 border-(--ui-primary) ps-(--ui-space-10) text-(length:--ui-text-3)">
              <cite className="font-medium not-italic text-(--ui-primary-ink)">{quote.author}</cite>
              <p className="text-(--ui-ink-2) [overflow-wrap:anywhere]">{quote.text}</p>
            </blockquote>
          )}
          <ol className="grid min-w-0 list-decimal gap-(--ui-space-2) ps-(--ui-space-16) text-(--ui-ink-1) [overflow-wrap:anywhere]">
            {questions.map((q, i) => (
              <li key={i} title={q.question} className={cn(!texts[i] && 'text-(--ui-ink-3)')}>{texts[i] || '未回答'}</li>
            ))}
          </ol>
        </div>
        {error}
        <div className="flex min-w-0 items-center justify-between gap-(--ui-space-8)">
          <button type="button" className="iris-answer-link" onClick={() => edit(Math.max(firstOpen, 0))} disabled={sending}>返回修改</button>
          {onSend && <Action variant="primary" size="compact" busy={sending} disabled={!texts.some(Boolean)} onClick={onSend}>{sendLabel}</Action>}
        </div>
        {footnote}
      </section>
    )
  }

  const options = question?.options ?? []
  const labelId = `${headingId}-q`
  return (
    <section data-plan-answer="asking" aria-labelledby={headingId} onKeyDown={onKeyDown} className="iris-answer grid min-w-0 gap-(--ui-space-12)">
      {header(inChat ? '请确认' : '需要你确认', `${at + 1} / ${total}`)}
      {at > 0 && (
        <ul className="grid min-w-0 gap-(--ui-space-4)" aria-label="已答问题">
          {questions.slice(0, at).map((q, i) => (
            <li key={i} className="iris-answer-done" title={q.question}>
              {(!inChat || texts[i]) && <Check className="size-(--ui-icon-sm) shrink-0 text-(--ui-ink-3)" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{i + 1}. {texts[i] || '未回答'}</span>
              <button type="button" className="iris-answer-link font-semibold" aria-label={`修改第 ${i + 1} 题`} onClick={() => edit(i)}>修改</button>
            </li>
          ))}
        </ul>
      )}
      <div data-plan-question={at + 1} className="grid min-w-0 gap-(--ui-space-4)">
        <p id={labelId} className="font-semibold text-(--ui-ink-1) [overflow-wrap:anywhere]">{at + 1}. <InlineMarkdown text={question?.question ?? ''} /></p>
        {question?.reopen_reason && <p className="text-(length:--ui-text-3) text-(--ui-ink-3)">再次确认的原因：<InlineMarkdown text={question.reopen_reason} /></p>}
        {options.length > 0 && (
          <div role="radiogroup" aria-labelledby={labelId} className="grid min-w-0">
            {options.map(o => (
              <Option key={o.label} checked={draft.choice === o.label} onPick={() => pick(o.label)}>
                {o.label}
                {o.recommended && <Badge tone="primary" icon={false} className="ms-(--ui-space-8)">推荐</Badge>}
                {o.detail && <span className="block text-(length:--ui-text-3) text-(--ui-ink-3)">{o.detail}</span>}
              </Option>
            ))}
            <Option checked={other[at] && !draft.choice} onPick={pickOther}>其他</Option>
          </div>
        )}
        {(!options.length || (other[at] && !draft.choice) || (!!draft.choice && !!draft.note.trim())) && (
          <Control
            kind="textarea"
            rows={2}
            aria-label={!options.length ? '你的答复' : draft.choice ? '补充说明' : '其他答复'}
            placeholder={!options.length ? '写下你的答复' : '写下你的想法'}
            autoFocus={!!options.length}
            value={draft.note}
            onChange={event => onChangeDraft(at, { note: event.target.value })}
          />
        )}
      </div>
      <div className="flex min-w-0 items-center justify-between gap-(--ui-space-8)">
        {at > 0 ? <button type="button" className="iris-answer-link" onClick={() => go(at - 1)}>上一题</button> : <span />}
        <Action variant="primary" size="compact" disabled={!answered && at === total - 1 && !texts.some(Boolean)} onClick={forward}>
          {at < total - 1 ? '下一题' : '预览答复'}
        </Action>
      </div>
    </section>
  )
}

function Option({ checked, onPick, children }: { checked: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={checked} className="iris-answer-option" onClick={onPick}>
      <span className="iris-answer-radio" aria-hidden />
      <span className="min-w-0 text-start [overflow-wrap:anywhere]">{children}</span>
    </button>
  )
}
