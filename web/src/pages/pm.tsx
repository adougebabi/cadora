import { MemberAvatar } from '@/components/bot/avatar'
import { EmptyState } from '@/components/patterns'
import { useUi } from '@/store/ui'
import '@/components/layout/project-header.css'
import { useIsDesktop } from '@/lib/use-desktop'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { ChevronLeft, Settings, UsersRound } from 'lucide-react'
import { ListSkeleton, QueryView } from '@/components/common'
import { MessageList } from '@/components/chat'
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
    <div data-chat-layout="pm" className="flex min-h-full flex-col max-[769px]:h-full max-[769px]:min-h-0 max-[769px]:overflow-hidden lg:h-full lg:min-h-0 lg:overflow-hidden">
      <PmBar name={name} pm={pm} loading={bots.isPending} error={bots.isError} />
      <ChatPane layout="pm" conversationId={`pm:${pid}`} placeholder={`给${pm?.name ?? ' PM'} 发消息…`}>
        <QueryView query={messages} loading={<ListSkeleton rows={4} />} empty={<EmptyState scope="section" reason="new" title={t('chat.empty')} detail={t('chat.emptyDetail')} />}>
          {(list) => <MessageList autoScroll directPm={pm} messages={pmCards(list)} tasks={tasks.data} projectId={pid} focusDecisionId={focusDecisionId} onFocusDecisionHandled={clearFocusDecision} focusMessageId={focusMessageId} onFocusMessageHandled={clearFocusMessage} onTaskClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })} />}
        </QueryView>
      </ChatPane>
    </div>
  )
}

function PmBar({ name, pm, loading, error }: { name: string; pm?: Bot; loading: boolean; error: boolean }) {
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const navigate = useNavigate()
  const openMembers = useUi(s => s.openMembers)
  const online = pm?.enabled !== false && !!pm?.status && pm.status !== 'offline'
  const desktop = useIsDesktop('(min-width: 769px)')
  const presence = pm ? (online ? '在线' : pm.status ? '离线' : '状态未知') : error ? '读取 PM 状态失败' : loading ? '正在读取…' : '暂无 PM'
  const status = <div data-testid="pm-bar-status" className="iris-project-sub mt-(--ui-space-4)" data-idle={online ? undefined : ''}>{presence} · {name || pid}</div>
  const avatar = pm && <span className="relative flex shrink-0"><MemberAvatar bot={pm} size={44} /><span aria-hidden data-status-dot={pm.status} className="iris-status-dot" /></span>
  const title = <h1 className="truncate" title={pm?.name}>{pm?.name ?? 'PM'}<span className="sr-only"> / PM 直连</span></h1>
  const settings = <button type="button" className="iris-icon-btn" aria-label="项目设置" onClick={() => navigate({ to: '/p/$pid/settings', params: { pid } })}><Settings aria-hidden /></button>
  if (desktop) return (
    <header data-testid="pm-bar" data-page-header="desktop" data-page-top-bar="desktop" className="iris-project-header flex h-(--ui-page-header-h) shrink-0 items-center gap-3.5 px-8">
      {avatar}
      <div className="min-w-0 flex-1 [&_h1]:text-(length:--ui-text-1)!">{title}{status}</div>
      <div className="flex items-center gap-4">
        <button type="button" className="iris-members-btn" data-members-pill onClick={() => openMembers(pid)}><UsersRound aria-hidden />成员与动态</button>
        {settings}
      </div>
    </header>
  )
  return (
    <header data-testid="pm-bar" data-page-top-bar="mobile" data-mobile-page-header className="iris-project-header pt-safe flex h-(--ui-page-header-mobile-h) shrink-0 items-center ps-(--ui-space-10) pe-(--ui-space-10)">
      <button type="button" className="iris-icon-btn" aria-label="返回工作台" onClick={() => void navigate({ to: '/' })}><ChevronLeft aria-hidden className="size-(--ui-icon-lg)!" /></button>
      <span className="ms-1.5 flex">{avatar}</span>
      <div className="ms-2.5 min-w-0 flex-1 [&_h1]:text-(length:--ui-text-page-header-mobile)! [&_h1]:leading-6!" data-mobile-header-titles>{title}{status}</div>
      <div className="flex items-center gap-(--ui-space-2)">
        <button type="button" className="iris-icon-btn" aria-label="成员与动态" data-members-pill onClick={() => openMembers(pid)}><UsersRound aria-hidden /></button>
        {settings}
      </div>
    </header>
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
        summary: m.summary || m.text,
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
