import { Button } from '@/components/ui/button'
import { useIsDesktop } from '@/lib/use-desktop'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { ChevronLeft, Crown, Settings } from 'lucide-react'
import { EmptyState, ListSkeleton, QueryView } from '@/components/common'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { awaitingReply, useBots, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { Bot, DecisionCardMessage, Message } from '@/lib/types'

/** ui-design-language 三.2: PM 直连 is a one-on-one room, so the feed keeps to one centred 860px column. */
const COLUMN = 'mx-auto w-full max-w-[860px]'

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
    // The user bubble and primary actions here use the brand Indigo #4F46E5 (ui-design-language 一.2), light theme only.
    <div className="flex min-h-svh flex-col max-[769px]:h-full max-[769px]:min-h-0 [--primary:#4F46E5] [--primary-foreground:#FFFFFF] dark:[--primary:oklch(0.8_0.12_277)] dark:[--primary-foreground:oklch(0.17_0.02_277)]">
      <PmBar name={name} pm={pm} loading={bots.isPending} />
      <ChatDropZone conversationId={`pm:${pid}`} className="flex min-h-0 flex-1 flex-col">
        <div className={cn(COLUMN, 'flex-1 max-[769px]:overflow-y-auto')}>
          <QueryView query={messages} loading={<ListSkeleton rows={4} />} empty={<EmptyState title={t('chat.empty')} detail={t('chat.emptyDetail')} />}>
            {(list) => <MessageList autoScroll directPm={pm} messages={pmCards(list)} tasks={tasks.data} projectId={pid} focusDecisionId={focusDecisionId} onFocusDecisionHandled={clearFocusDecision} onTaskClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })} />}
          </QueryView>
        </div>
        <div className={cn(COLUMN, 'sticky bottom-0 z-10')}>
          <Composer conversationId={`pm:${pid}`} placeholder={`问 ${name || '项目'} · PM…`} />
        </div>
      </ChatDropZone>
    </div>
  )
}

function PmBar({ name, pm, loading }: { name: string; pm?: Bot; loading: boolean }) {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const online = pm?.enabled !== false && !!pm?.status && pm.status !== 'offline'
  const desktop = useIsDesktop('(min-width: 769px)')
  const status = pm ? (
    <p data-testid="pm-bar-status" className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground tabular-nums">
      <span>PM 智能体 ·</span>
      <span>{Number.isFinite(pm.costToday) ? t('group.costToday', { cost: pm.costToday.toFixed(2) }) : '今日花费未知'}</span>
      <span aria-hidden>·</span>
      <span className={cn(online && 'text-success')}>
        {online ? t('spaceState.online') : pm.status ? t('spaceState.offline') : '状态未知'}
      </span>
    </p>
  ) : (
    <p data-testid="pm-bar-status" className="text-xs text-muted-foreground">
      PM 智能体 · {loading ? '加载中…' : '今日花费未知 · 状态未知'}
    </p>
  )
  if (desktop) return (
    <DesktopPageHeader testId="pm-bar" project={name || pid} title="PM 直连" subtitle={status}
      actions={
        <Button variant="ghost" size="icon-touch" aria-label="项目设置" render={<Link to="/p/$pid/settings" params={{ pid }} />}>
          <Settings />
        </Button>
      }
    />
  )
  return (
    <header data-testid="pm-bar" className="pt-safe sticky top-0 z-20 bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="flex h-16 border-b items-center gap-1 px-1 sm:px-3">

        <Link
          to="/"
          aria-label={t('nav.back')}
          className="grid size-11 shrink-0 place-items-center rounded-full text-foreground hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-ring lg:hidden dark:hover:bg-white/10"
        >
          <ChevronLeft className="size-5" />
        </Link>
        <Crown className="me-1 size-5 shrink-0 fill-current text-primary" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h1 className="text-[15px] font-semibold">PM 直连</h1>
          {status}
        </div>
        <Link to="/p/$pid/settings" params={{ pid }} aria-label="项目设置" className="grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring lg:hidden"><Settings className="size-5"/></Link>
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
