import { EmptyState } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '@/lib/use-desktop'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { Settings } from 'lucide-react'
import { ListSkeleton, QueryView } from '@/components/common'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { awaitingReply, useBots, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { Bot, DecisionCardMessage, Message } from '@/lib/types'

// Use the pane's width on both sides of the message scrollbar.
const COLUMN = 'mx-auto w-full max-lg:max-w-[860px] lg:reading-width lg:[--reading-available:100cqi]'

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
      <ChatDropZone conversationId={`pm:${pid}`} className="flex min-h-0 flex-1 flex-col lg:@container">
        <div className="contents lg:block lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:[scrollbar-width:thin]">
          <div className={cn(COLUMN, 'chat-column-scroll flex-1 max-[769px]:min-h-0 max-[769px]:overflow-y-auto')}>
            <QueryView query={messages} loading={<ListSkeleton rows={4} />} empty={<EmptyState scope="section" reason="new" title={t('chat.empty')} detail={t('chat.emptyDetail')} />}>
              {(list) => <MessageList autoScroll directPm={pm} messages={pmCards(list)} tasks={tasks.data} projectId={pid} jumpOffset="bottom-24 lg:bottom-2" focusDecisionId={focusDecisionId} onFocusDecisionHandled={clearFocusDecision} onTaskClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })} />}
            </QueryView>
          </div>
        </div>
        <div className="contents lg:block lg:shrink-0 lg:border-t lg:border-[var(--border-default)] lg:bg-[var(--bg-surface)]">
          <div className={cn(COLUMN, 'chat-column-composer sticky bottom-0 z-10 max-[769px]:shrink-0 lg:[&>div]:bg-transparent')}>
            <Composer conversationId={`pm:${pid}`} placeholder={`问 ${name || '项目'} · PM…`} />
          </div>
        </div>
      </ChatDropZone>
    </div>
  )
}

function PmBar({ name, pm, loading, error }: { name: string; pm?: Bot; loading: boolean; error: boolean }) {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const online = pm?.enabled !== false && !!pm?.status && pm.status !== 'offline'
  const desktop = useIsDesktop('(min-width: 769px)')
  const cost = pm && Number.isFinite(pm.costToday) ? t('group.costToday', { cost: pm.costToday.toFixed(2) }) : '今日花费未知'
  const presence = online ? t('spaceState.online') : pm?.status ? t('spaceState.offline') : '状态未知'
  const status = pm ? (
    <p data-testid="pm-bar-status" className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground tabular-nums">
      <span>PM 智能体 ·</span>
      <span>{cost}</span>
      <span aria-hidden>·</span>
      <span className={cn(online && 'text-running-ink')}>
        {presence}
      </span>
    </p>
  ) : (
    <p data-testid="pm-bar-status" className="text-xs text-muted-foreground">
      PM 智能体 · {loading ? '加载中…' : '今日花费未知 · 状态未知'}
    </p>
  )
  const actions = (
    <Button variant="ghost" size="sm" iconOnly aria-label="项目设置" nativeButton={false}
      render={<Link to="/p/$pid/settings" params={{ pid }} />}>
      <Settings />
    </Button>
  )
  if (desktop) return <DesktopPageHeader className="sticky top-0 z-20 lg:static" testId="pm-bar" project={name || pid} title="PM 直连" subtitle={status} actions={actions} />
  const subtitle = pm ? `PM 智能体 · ${cost} · ${presence}`
    : error ? '读取 PM 状态失败'
    : loading ? '正在读取 PM 状态…'
    : '暂无 PM 智能体'
  return (
    <MobilePageHeader testId="pm-bar" back="home" title={`${name || pid} · PM 直连`}
      subtitle={subtitle}
      actions={actions}
    />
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
        tasks: m.tasks.map(({ side, title, botName, criteria }) => ({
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
