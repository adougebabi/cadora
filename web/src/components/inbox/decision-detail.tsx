import { Check, Star } from 'lucide-react'
import { Markdown } from '@/components/chat/markdown'
import { Badge, Inset, Text } from '@/components/patterns'
import { useMessages } from '@/lib/queries'
import type { DecisionCardMessage, InboxItem, Message } from '@/lib/types'
import { replaceUtcWithBeijing } from '@/lib/wait-reason'

export function useInboxDecision(item: InboxItem) {
  const enabled = item.kind === 'decision'
  const decisionId = enabled ? item.id.replace(/^decision:/, '') : undefined
  const conversation = item.source?.conversationId ?? (item.projectId ? `pm:${item.projectId}` : '')
  const messages = useMessages(conversation, enabled && !!conversation)
  const find = (list: Message[] | undefined) => list?.find(
    (message): message is DecisionCardMessage => message.kind === 'decision' && message.decisionId === decisionId,
  )
  const decision = find(messages.data) ?? messages.data?.find(
    (message): message is DecisionCardMessage => message.kind === 'decision' && message.id === item.source?.messageId,
  )
  const otherConversation = item.projectId ? `${conversation.startsWith('group:') ? 'pm' : 'group'}:${item.projectId}` : ''
  const otherMessages = useMessages(otherConversation, enabled && !!otherConversation && !messages.isPending && !decision)
  return {
    decision: enabled ? decision ?? find(otherMessages.data) : undefined,
    loading: !!conversation && (messages.isLoading || (!!otherConversation && !decision && otherMessages.isLoading)),
  }
}

export function InboxDecisionDetail({ heading, decision, loading, detail, choice, resolved, actions }: {
  heading: string
  decision?: DecisionCardMessage
  loading: boolean
  detail: string
  choice?: string
  resolved: boolean
  actions: InboxItem['actions']
}) {
  const question = decision?.question?.trim()
  const context = (decision?.situation || decision?.context)?.trim()
  const body = [...new Set([question, context, decision?.draft?.summary?.trim()].filter((text): text is string => !!text && text !== heading))]
  const options = decision?.options ?? actions.map(action => ({
    ...action, detail: '', recommended: action.primary,
  }))

  return (
    <div className="grid min-w-0 gap-(--ui-space-24) py-(--ui-space-20) [overflow-wrap:anywhere]">
      <section className="grid gap-(--ui-space-8)">
        <Text kind="title" render={<h3 />}>问题正文</Text>
        <div className="grid min-w-0 gap-(--ui-space-8) text-(length:--ui-text-2) text-(--ui-ink-2)">
          {body.length > 0 ? body.map(text => <Markdown key={text} text={replaceUtcWithBeijing(text)} />)
            : decision ? <Markdown text={question || context || detail || '未知（决策消息未提供正文）'} />
            : <Markdown text={detail || (loading ? '正在读取决策正文…' : '未知（未找到决策消息）')} />}
        </div>
      </section>
      <section className="grid gap-(--ui-space-12)">
        <Text kind="title" render={<h3 />}>决策选项</Text>
        {!decision && <Text kind="meta" render={<p />}>{loading ? '正在读取完整选项…' : '完整选项未知（未找到决策消息）'}</Text>}
        {options.length > 0 && <Inset render={<ul />} className="divide-y divide-(--ui-border-card)">
          {options.map(option => (
            <li key={option.id} className="grid min-w-0 gap-(--ui-space-4) py-(--ui-space-12) first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
                <Text kind="body" className="min-w-0 font-semibold text-(--ui-ink-1)">{option.label}</Text>
                {option.recommended && <Badge tone="primary" icon={<Star />}>推荐</Badge>}
              </div>
              {option.detail && <Text kind="body" render={<p />} className="whitespace-pre-wrap">{replaceUtcWithBeijing(option.detail)}</Text>}
            </li>
          ))}
        </Inset>}
      </section>
      <dl className="grid gap-(--ui-space-8) border-t border-(--ui-border-card) pt-(--ui-space-12)">
        <div className="flex flex-wrap items-baseline gap-x-(--ui-space-12) gap-y-(--ui-space-4)">
          <Text kind="body" render={<dt />} className="font-semibold text-(--ui-ink-1)">当前选择</Text>
          <Text kind="body" render={<dd />} aria-live="polite" className="min-w-0">
            {choice ? <Badge tone="success" icon={<Check />} className="h-auto max-w-full whitespace-normal">{choice}</Badge>
              : resolved ? '未知（未记录选项）' : '尚未选择'}
          </Text>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-(--ui-space-12) gap-y-(--ui-space-4)">
          <Text kind="body" render={<dt />} className="font-semibold text-(--ui-ink-1)">后续动作</Text>
          <Text kind="body" render={<dd />} className="min-w-0">{resolved ? '由 PM 按所选方案跟进' : '确认后由 PM 安排执行'}</Text>
        </div>
      </dl>
    </div>
  )
}
