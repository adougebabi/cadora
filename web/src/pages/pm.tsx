import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { ChevronLeft, Crown, Settings } from 'lucide-react'
import { EmptyState, ListSkeleton, QueryView } from '@/components/common'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { awaitingReply, useBots, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { Bot } from '@/lib/types'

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
  const markRead = useMarkRead()
  const lastId = [...(messages.data ?? [])].reverse().find((m) => !(m.kind === 'text' && m.localStatus))?.id
  useEffect(() => {
    if (lastId) markRead.mutate(`pm:${pid}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId])
  const pm = bots.data?.find((b) => b.role === 'pm')
  const name = project.data?.name ?? ''

  return (
    // The user bubble and primary actions here use the brand Indigo #4F46E5 (ui-design-language 一.2), light theme only.
    <div className="flex min-h-svh flex-col max-[769px]:h-full max-[769px]:min-h-0 [--primary:#4F46E5] [--primary-foreground:#FFFFFF] dark:[--primary:oklch(0.8_0.12_277)] dark:[--primary-foreground:oklch(0.17_0.02_277)]">
      <PmBar name={name} pm={pm} />
      <ChatDropZone conversationId={`pm:${pid}`} className="flex min-h-0 flex-1 flex-col">
        <div className={cn(COLUMN, 'flex-1 max-[769px]:overflow-y-auto')}>
          <QueryView query={messages} loading={<ListSkeleton rows={4} />} empty={<EmptyState title={t('chat.empty')} detail={t('chat.emptyDetail')} />}>
            {(list) => <MessageList autoScroll messages={list} tasks={tasks.data} projectId={pid} onTaskClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })} />}
          </QueryView>
        </div>
        <div className={cn(COLUMN, 'sticky bottom-0 z-10')}>
          <Composer conversationId={`pm:${pid}`} placeholder={t('chat.placeholder')} />
        </div>
      </ChatDropZone>
    </div>
  )
}

function PmBar({ name, pm }: { name: string; pm?: Bot }) {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/pm' })
  const online = pm ? pm.status !== 'offline' : undefined
  return (
    <header data-testid="pm-bar" className="pt-safe sticky top-0 z-20 bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="flex h-16 border-b lg:h-12 items-center gap-1 px-1 sm:px-3">

        <Link
          to="/"
          aria-label={t('nav.back')}
          className="grid size-11 shrink-0 place-items-center rounded-full text-foreground hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-ring lg:hidden dark:hover:bg-white/10"
        >
          <ChevronLeft className="size-5" />
        </Link>
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 lg:hidden"><Crown className="size-5 text-warning"/></span>
        <div className="flex min-w-0 flex-1 gap-0.5 max-lg:ps-1 max-lg:flex-col lg:items-center lg:gap-3">
          <h1 className="flex min-w-0 items-center gap-1.5 text-[15px] font-medium">
            <span className="truncate lg:hidden">{pm?.name ?? 'PM'}</span>
            <span className="hidden min-w-0 truncate lg:block">{name || 'cadora'}</span>
            <span className="hidden shrink-0 text-muted-foreground lg:block" aria-hidden>/</span>
            <span className="hidden shrink-0 lg:block">PM 直连</span>
          </h1>
          {pm && (
            <p data-testid="pm-bar-status" className="flex min-w-0 items-center gap-2 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
              {name && <span className="min-w-0 max-w-20 truncate lg:hidden">{name.split(' · ')[0]} ·</span>}
              <span>{Number.isFinite(pm.costToday) ? t('group.costToday', { cost: pm.costToday.toFixed(2) }) : '今日花费未知'}</span>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1">
                <span className={cn('size-1.5 rounded-full', online ? 'bg-[#06B6D4]' : 'bg-muted-foreground/50')} aria-hidden />
                {online ? t('spaceState.online') : t('spaceState.offline')}
              </span>
            </p>
          )}
        </div>
        <Link to="/p/$pid/settings" params={{ pid }} aria-label="项目设置" className="grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring lg:hidden"><Settings className="size-5"/></Link>
      </div>
    </header>
  )
}
