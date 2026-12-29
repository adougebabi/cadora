import { Check, ChevronRight, Star } from 'lucide-react'
import { Markdown } from '@/components/chat/markdown'
import { Badge, Inset, Text } from '@/components/patterns'
import { useLoadMessage, useMessages } from '@/lib/queries'
import type { DecisionCardMessage, InboxItem, Message, TextMessage } from '@/lib/types'
import { replaceUtcWithBeijing } from '@/lib/wait-reason'
import { useEffect, useId, useRef, useState } from 'react'

type DecisionMessage = DecisionCardMessage | TextMessage

function isDecisionMessage(message: Message): message is DecisionMessage {
  return message.kind === 'decision' || (message.kind === 'text' && !!message.decisionId && !!message.options)
}

export function useInboxDecision(item: InboxItem) {
  const enabled = item.kind === 'decision'
  const decisionId = enabled ? item.id.replace(/^decision:/, '') : undefined
  const sourceId = enabled ? item.source?.messageId : undefined
  const conversation = item.source?.conversationId ?? item.decision?.conversationId ?? (item.projectId ? `pm:${item.projectId}` : '')
  const messages = useMessages(conversation, enabled && !!conversation)
  const [missingSource, setMissingSource] = useState<string>()
  const find = (list: Message[] | undefined) => list?.find(
    (message): message is DecisionMessage => isDecisionMessage(message) && message.decisionId === decisionId,
  )
  const source = sourceId ? messages.data?.find(message => message.id === sourceId) : undefined
  const decision = source && isDecisionMessage(source) ? source : find(messages.data)
  const sourcePending = !!(sourceId && !source && !decision && missingSource !== sourceId && messages.data)
  useLoadMessage(conversation, sourcePending ? sourceId : undefined, messages.data, () => setMissingSource(sourceId))
  const otherConversation = item.projectId ? `${conversation.startsWith('group:') ? 'pm' : 'group'}:${item.projectId}` : ''
  const otherMessages = useMessages(otherConversation, enabled && !!otherConversation && !messages.isLoading && !decision && !item.decision)
  const message = decision ?? find(otherMessages.data)
  // The inbox item also carries the text the question refers to (「按上面说的…」), which the chat card leaves out.
  const context = item.decision?.context
  const matchedDecision = !enabled ? undefined
    : message?.kind === 'decision' && context && !message.context ? { ...message, context } : message ?? item.decision
  return {
    decision: matchedDecision,
    loading: enabled && !matchedDecision && (messages.isLoading || sourcePending || otherMessages.isLoading),
  }
}

export function InboxDecisionDetail({ decision, detail, choice, chosenOptionId, resolved, actions, pendingOption, revealChoice, onChoose }: {
  decision?: DecisionMessage
  detail: string
  choice?: string
  chosenOptionId?: string
  resolved: boolean
  actions: InboxItem['actions']
  pendingOption?: string
  revealChoice: boolean
  onChoose: (id: string) => void
}) {
  const optionGroupId = useId()
  const currentChoice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (revealChoice && choice) {
      currentChoice.current?.focus({ preventScroll: true })
      currentChoice.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [revealChoice, choice])
  const card = decision?.kind === 'decision' ? decision : undefined
  const legacy = decision?.kind === 'text' ? decision : undefined
  const body = [...new Set([
    decision?.question, card?.situation, card?.context, card?.draft?.summary, legacy?.summary, legacy?.text,
  ].map(text => text?.trim()).filter((text): text is string => !!text))]
  if (!body.length && detail && !/^推荐[：:]/.test(detail)) body.push(detail)
  const recommendation = detail.match(/^推荐[：:]\s*([^\n]+)/)?.[1]
  const options = decision?.options ?? actions.map(action => {
    const prefix = `${action.label}。`
    return {
      ...action,
      detail: recommendation?.startsWith(prefix) ? recommendation.slice(prefix.length).trim() : '',
      recommended: recommendation === action.label || recommendation?.startsWith(prefix),
    }
  })

  return (
    <div className="grid min-w-0 gap-(--ui-space-12) py-(--ui-space-12) [overflow-wrap:anywhere] xl:gap-(--ui-space-20) xl:py-(--ui-space-20)">
      <section className="grid min-w-0 gap-(--ui-space-8)">
        <Text kind="title" render={<h3 />}>问题正文</Text>
        <div className="grid min-w-0 gap-(--ui-space-8) text-(length:--ui-text-2) text-(--ui-ink-2)">
          {body.length > 0 ? body.map(text => <Markdown key={text} text={replaceUtcWithBeijing(text)} />)
            : <p>未知（决策消息未提供正文）</p>}
        </div>
      </section>
      <section className="grid min-w-0 gap-(--ui-space-12)">
        <Text kind="title" id={optionGroupId} render={<h3 />}>决策选项</Text>
        {!decision?.options && <Text kind="meta" render={<p />}>完整选项未知（决策消息未提供选项）</Text>}
        {decision?.options?.length === 0 && <Text kind="body" render={<p />}>没有可选项</Text>}
        {options.length > 0 && <Inset render={<ul />} aria-labelledby={optionGroupId} className="min-w-0 divide-y divide-(--ui-border-card)">
          {options.map((option, index) => {
            const canChoose = !resolved && actions.some(action => action.id === option.id)
            const descriptionId = `${optionGroupId}-description-${index}`
            const recommendationId = `${optionGroupId}-recommendation-${index}`
            const optionText = <>
              <span className="flex min-w-0 items-start justify-between gap-(--ui-space-8)">
                <span className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
                  <Text kind="body" className="min-w-0 font-semibold text-(--ui-ink-1)">{option.label}</Text>
                  {option.recommended && <Badge id={recommendationId} tone="primary" icon={<Star fill="currentColor" />} className="text-(--ui-primary-ink)">推荐</Badge>}
                  {(chosenOptionId ? chosenOptionId === option.id : choice === option.label) &&
                    <Badge tone="success" icon={<Check />}>已选择</Badge>}
                </span>
                {canChoose && <ChevronRight aria-hidden className="mt-(--ui-space-4) size-(--ui-icon-sm) shrink-0 text-(--ui-ink-2)" />}
              </span>
              {option.detail?.trim()
                ? <Text id={descriptionId} kind="body" className="whitespace-pre-wrap">{replaceUtcWithBeijing(option.detail)}</Text>
                : <Text id={descriptionId} kind="meta">说明未知（决策消息未提供说明）</Text>}
            </>
            const layout = 'grid min-w-0 gap-(--ui-space-4) py-(--ui-space-12)'
            return (
              <li key={option.id} className="first:-mt-(--ui-space-12) last:-mb-(--ui-space-12)">
                {canChoose ? (
                  <button type="button" className={`inbox-decision-option ${layout}`} aria-label={`选择：${option.label}`}
                    aria-describedby={option.recommended ? `${recommendationId} ${descriptionId}` : descriptionId}
                    aria-busy={pendingOption === option.id || undefined} disabled={!!pendingOption}
                    onClick={() => onChoose(option.id)}>
                    {optionText}
                  </button>
                ) : <div className={layout}>{optionText}</div>}
              </li>
            )
          })}
        </Inset>}
      </section>
      <dl className="grid gap-(--ui-space-8) border-t border-(--ui-border-card) pt-(--ui-space-12)">
        <div ref={currentChoice} tabIndex={-1} className="flex scroll-mb-(--ui-space-96) flex-wrap items-baseline gap-x-(--ui-space-12) gap-y-(--ui-space-4)">
          <Text kind="body" render={<dt />} className="font-semibold text-(--ui-ink-1)">当前选择</Text>
          <Text kind="body" render={<dd />} aria-live="polite" className="min-w-0">
            {choice ? <Badge tone="success" icon={<Check />} className="h-auto max-w-full whitespace-normal">{choice}</Badge>
              : resolved || !decision ? '未知（未记录选项）' : '尚未选择'}
          </Text>
        </div>
      </dl>
    </div>
  )
}
