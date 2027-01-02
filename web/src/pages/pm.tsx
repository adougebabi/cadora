import { MemberAvatar } from '@/components/bot/avatar'
import { EmptyState } from '@/components/patterns'
import { useUi } from '@/store/ui'
import '@/components/layout/project-header.css'
import { useIsDesktop } from '@/lib/use-desktop'
import { MobileTrailHeader } from '@/components/layout/mobile-trail'
import { ViewHeader } from '@/components/layout/view-header'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { UsersRound } from 'lucide-react'
import { ListSkeleton, QueryView } from '@/components/common'
import { MessageList } from '@/components/chat'
import { groupRecords, pmReadingMode } from '@/components/chat/presentation'
import { pmReadingMessages } from '@/components/chat/pm-reading'
import '@/components/chat/pm-reading.css'
import { ChatPane } from '@/components/chat/pane'
import { awaitingReply, useBots, useLoadMessage, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { focusedMessageId } from '@/lib/message-focus'
import { toast } from 'sonner'
import type { Bot, DecisionCardMessage, Message } from '@/lib/types'

export default function PmPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const project = useProject(pid)
  const messages = useMessages(`pm:${pid}`)
  // Task ids in PM's replies show each task's state and bot (T-98).
  const tasks = useTasks(pid)
  // Keep PM's status and today's cost fresh while a reply is coming.
  const bots = useBots(pid, awaitingReply(messages.data) ? 3_000 : undefined)
  const navigate = useNavigate()
  const hash = useLocation({ select: (location) => location.hash })
  const focusDecisionId = /^D-[A-Za-z0-9_-]+$/.test(hash) ? hash : undefined
  const clearFocusDecision = useCallback(() => {
    void navigate({ to: '/p/$pid/pm', params: { pid }, hash: '', replace: true })
  }, [navigate, pid])
  const focusMessageId = focusedMessageId(hash)
  const clearFocusMessage = useCallback(() => {
    void navigate({ to: '/p/$pid/pm', params: { pid }, hash: '', replace: true })
  }, [navigate, pid])
  useLoadMessage(`pm:${pid}`, focusMessageId, messages.data, () => {
    toast.error('这条消息已不在私聊记录里')
    clearFocusMessage()
  })
  const markRead = useMarkRead()
  const lastId = [...(messages.data ?? [])].reverse().find((m) => !(m.kind === 'text' && m.localStatus))?.id
  useEffect(() => {
    if (lastId) markRead.mutate(`pm:${pid}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId])
  const pm = bots.data?.find((b) => b.role === 'pm' && !b.deleted)
  const name = project.data?.name.split(' · ')[0].trim() ?? ''

  return (
    <div data-chat-layout="pm" data-pm-reading={pmReadingMode} className="flex min-h-full min-w-0 flex-col">
      <PmBar name={name} pm={pm} loading={bots.isPending} error={bots.isError} />
      <ChatPane layout="pm" conversationId={`pm:${pid}`} placeholder={`给${pm?.name ?? ' PM'} 发消息…`}>
        <QueryView query={messages} loading={<ListSkeleton rows={4} />} empty={<EmptyState scope="section" reason="new" title={t('chat.empty')} detail={t('chat.emptyDetail')} />}>
          {(list) => {
            const cards = pmCards(list)
            const feed = pmReadingMode === 'full' && groupRecords ? pmReadingMessages(cards) : cards
            return <MessageList autoScroll directPm={pm} messages={feed} quoteFrom={cards} tasks={tasks.data} projectId={pid}
              focusDecisionId={focusDecisionId} onFocusDecisionHandled={clearFocusDecision}
              focusMessageId={focusMessageId} onFocusMessageHandled={clearFocusMessage}
              onTaskClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })} />
          }}
        </QueryView>
      </ChatPane>
    </div>
  )
}

function PmBar({ name, pm, loading, error }: { name: string; pm?: Bot; loading: boolean; error: boolean }) {
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const openMembers = useUi(s => s.openMembers)
  const online = pm?.enabled !== false && !!pm?.status && pm.status !== 'offline'
  const desktop = useIsDesktop('(min-width: 768px)')
  const presence = pm ? (online ? '在线' : pm.status ? '离线' : '状态未知') : error ? '读取 PM 状态失败' : loading ? '正在读取…' : '暂无 PM'
  const status = <span data-testid="pm-bar-status" className="sr-only" data-idle={online ? undefined : ''}>{presence} · {name || pid}</span>
  // PC: Cadora Channels 视图标题; members and settings live in the project column.
  if (desktop) return (
    <ViewHeader testId="pm-bar" title={pm?.name ?? 'PM'} accessibleSuffix="PM 直连"
      icon={pm && <span className="relative flex shrink-0"><MemberAvatar bot={pm} size={24} /><span aria-hidden data-status-dot={pm.status} className="iris-status-dot" /></span>}
      status={<span data-testid="pm-bar-status" className="iris-project-sub" data-idle={online ? undefined : ''}>{presence}</span>} />
  )
  // Cadora Mobile M13: "← 项目 / 薄荷 PM" with the presence kept for screen readers and tests.
  return (
    <MobileTrailHeader pid={pid} testId="pm-bar" title={<>{pm?.name ?? 'PM'}<span className="sr-only"> / PM 直连</span></>}
      actions={<>{status}<button type="button" className="iris-icon-btn" aria-label="成员与动态" data-members-pill onClick={() => openMembers(pid)}><UsersRound aria-hidden /></button></>} />
  )
}

// PM sends the draft and its confirmation separately. Keep the original feed
// intact for read receipts and reply tracking, and combine only linked cards.
function pmCards(messages: Message[]): Message[] {
  const drafts = new Map<string, DecisionCardMessage>()
  for (const m of messages) {
    if (m.author !== 'pm' || m.kind !== 'text' || !m.tasks?.length || !m.decisionId || !m.question) continue
    drafts.set(m.id, {
      ...m, kind: 'decision', draftId: m.id, decisionId: m.decisionId,
      question: m.question, options: m.options ?? [],
      resolved: m.resolved || m.draftState === 'created' || m.draftState === 'superseded',
      draft: {
        summary: m.summary || m.text, journey: m.journey,
        tasks: m.tasks.filter((_, i) => !m.draftTaskIds?.[i]).map(({ side, title, botName, criteria }) => ({
          title: side + '：' + title.replace(/^(前端|后端)\s*[:：]\s*/, ''),
          assignee: botName, criteria: criteria ?? [],
        })),
      },
    })
  }
  return messages.flatMap<Message>(m => {
    if (m.kind === 'decision' && m.author === 'pm' && m.draftId &&
        drafts.get(m.draftId)?.decisionId === m.decisionId) return []
    return drafts.get(m.id) ?? m
  })
}
