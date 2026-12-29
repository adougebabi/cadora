import { Check, Star } from 'lucide-react'
import { Markdown } from '@/components/chat/markdown'
import { ListSkeleton } from '@/components/common'
import { Badge, Inset, Text } from '@/components/patterns'
import { useLoadMessage, useMessages } from '@/lib/queries'
import type { DecisionCardMessage, InboxItem, Message, TextMessage } from '@/lib/types'
import { replaceUtcWithBeijing } from '@/lib/wait-reason'
import { useState } from 'react'

type DecisionMessage = DecisionCardMessage | TextMessage

function isDecisionMessage(message: Message): message is DecisionMessage {
  return message.kind === 'decision' || (message.kind === 'text' && !!message.decisionId && !!message.options)
}

export function useInboxDecision(item: InboxItem) {
  const enabled = item.kind === 'decision'
  const decisionId = enabled ? item.id.replace(/^decision:/, '') : undefined
  const sourceId = enabled ? item.source?.messageId : undefined
  const conversation = item.source?.conversationId ?? (item.projectId ? `pm:${item.projectId}` : '')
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
  const otherMessages = useMessages(otherConversation, enabled && !!otherConversation && !messages.isPending && !decision)
  const matchedDecision = enabled ? decision ?? find(otherMessages.data) : undefined
  return {
    decision: matchedDecision,
    loading: enabled && !matchedDecision && (messages.isLoading || sourcePending || otherMessages.isLoading),
  }
}

export function InboxDecisionDetail({ decision, loading, detail, choice, resolved, actions }: {
  decision?: DecisionMessage
  loading: boolean
  detail: string
  choice?: string
  resolved: boolean
  actions: InboxItem['actions']
}) {
  if (loading) return <ListSkeleton rows={3} avatar={false} />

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
        <Text kind="title" render={<h3 />}>决策选项</Text>
        {!decision?.options && <Text kind="meta" render={<p />}>完整选项未知（决策消息未提供选项）</Text>}
        {decision?.options?.length === 0 && <Text kind="body" render={<p />}>没有可选项</Text>}
        {options.length > 0 && <Inset render={<ul />} className="min-w-0 divide-y divide-(--ui-border-card)">
          {options.map(option => (
            <li key={option.id} className="grid min-w-0 gap-(--ui-space-4) py-(--ui-space-12) first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
                <Text kind="body" className="min-w-0 font-semibold text-(--ui-ink-1)">{option.label}</Text>
                {option.recommended && <Badge tone="primary" icon={<Star fill="currentColor" />} className="text-(--ui-primary-ink)">推荐</Badge>}
                {choice && (decision?.chosen ? decision.chosen === option.id : choice === option.label) &&
                  <Badge tone="success" icon={<Check />}>已选择</Badge>}
              </div>
              {option.detail?.trim()
                ? <Text kind="body" render={<p />} className="whitespace-pre-wrap">{replaceUtcWithBeijing(option.detail)}</Text>
                : <Text kind="meta" render={<p />}>说明未知（决策消息未提供说明）</Text>}
            </li>
          ))}
        </Inset>}
      </section>
      <dl className="grid gap-(--ui-space-8) border-t border-(--ui-border-card) pt-(--ui-space-12)">
        <div className="flex flex-wrap items-baseline gap-x-(--ui-space-12) gap-y-(--ui-space-4)">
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
