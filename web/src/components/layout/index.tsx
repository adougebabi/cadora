import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useRouterState } from '@tanstack/react-router'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { FolderPlus, Inbox, MessageCircle, Server, Settings, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isMock } from '@/lib/backend'
import { EmptyState, ListSkeleton, ErrorState, TimeAgo } from '@/components/common'
import { BotAvatar } from '@/components/bot/avatar'
import { BotSheet, MemberSheet } from '@/components/bot'
import { moodOf } from '@/components/chat'
import { useAllBots, useConversations, useProjects } from '@/lib/queries'
import { OverviewContext, useOverview } from '@/lib/overview'
import type { Bot, Conversation } from '@/lib/types'

function useIsDesktop() {
  const q = '(min-width: 1024px)'
  const [desktop, setDesktop] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const fn = () => setDesktop(m.matches)
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [])
  return desktop
}

const tabs = [
  { to: '/', key: 'chats', icon: MessageCircle },
  { to: '/inbox', key: 'inbox', icon: Inbox },
  { to: '/spaces', key: 'spaces', icon: Server },
  { to: '/settings', key: 'settings', icon: Settings },
] as const

export function PreviewAwareShell({ children }: { children: ReactNode }) {
  const frameworkPreview = useRouterState({ select: (state) => state.location.pathname === '/t-59' })
  return isMock && frameworkPreview ? children : <AppShell>{children}</AppShell>
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = useRouterState({ select: (s) => s.location.pathname })
  const routeProject = useParams({ strict: false, select: (params) => params.pid })
  // Inbox and spaces are global segments. Any existing project can supply them.
  const needsGlobalSegments = path === '/inbox' || path === '/spaces'
  const projects = useProjects(needsGlobalSegments)
  const projectId = routeProject ?? (needsGlobalSegments ? projects.data?.[0]?.id : undefined)
  const query = useOverview(projectId)
  return (
    <OverviewContext.Provider value={{ projectId, waitingForProject: needsGlobalSegments && projects.isPending, query }}>
      <ShellLayout path={path}>
        <OverviewNotice failed={!!projectId && !!query.data?.failures} />
        {children}
      </ShellLayout>
    </OverviewContext.Provider>
  )
}

function OverviewNotice({ failed }: { failed: boolean }) {
  const { t } = useTranslation()
  return (
    <div role="status">
      {failed && (
        <div className="mx-3 my-2 flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2.5 text-[13px] text-foreground">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <div>
            <p>{t('state.errorDetail')}</p>
            <p className="text-muted-foreground">{t('state.overviewRetry')}</p>
          </div>
        </div>
      )}
    </div>
  )
}

function ShellLayout({ path, children }: { path: string; children: ReactNode }) {
  const desktop = useIsDesktop()
  const topLevel = tabs.some((t) => t.to === path)

  if (desktop) {
    return (
      <Group orientation="horizontal" className="h-dvh">
        <Panel defaultSize={320} minSize={280} maxSize={400} className="flex flex-col border-r bg-muted/40">
          <SideRail />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ConversationList />
          </div>
        </Panel>
        <Separator className="w-1 bg-transparent transition-colors outline-none hover:bg-ring/40 focus-visible:bg-ring/60" />
        <Panel className="min-w-0">
          <main className="h-dvh overflow-y-auto">{children}</main>
        </Panel>
        <BotSheet />
        <MemberSheet />
      </Group>
    )
  }

  return (
    <div className="min-h-svh">
      <main className={cn(topLevel && 'pb-20')}>{children}</main>
      {topLevel && <TabBar path={path} />}
      <BotSheet />
      <MemberSheet />
    </div>
  )
}

function TabBar({ path }: { path: string }) {
  const { t } = useTranslation()
  return (
    <nav aria-label="主导航" className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur">
      <ul className="grid grid-cols-4">
        {tabs.map(({ to, key, icon: Icon }) => {
          const active = path === to
          return (
            <li key={to}>
              <Link to={to} className={cn('flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] outline-none focus-visible:bg-accent', active ? 'text-primary' : 'text-muted-foreground')} aria-current={active ? 'page' : undefined}>
                <Icon className="size-[22px]" strokeWidth={active ? 2.25 : 1.75} />
                {t(`nav.${key}`)}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Desktop only: the tab destinations as a compact row above the conversation list. */
function SideRail() {
  const { t } = useTranslation()
  const path = useRouterState({ select: (s) => s.location.pathname })
  return (
    <div className="flex h-14 items-center gap-1 border-b px-3">
      <span className="flex-1 text-[17px] font-semibold">{t('app.name')}</span>
      <Link to="/projects/new" aria-label={t('home.newProject')} title={t('home.newProject')} className={cn('flex size-9 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50', path === '/projects/new' ? 'bg-accent text-foreground' : 'text-muted-foreground')}>
        <FolderPlus className="size-[18px]" />
      </Link>
      {tabs.slice(1).map(({ to, key, icon: Icon }) => (
        <Link key={to} to={to} aria-label={t(`nav.${key}`)} title={t(`nav.${key}`)} className={cn('flex size-9 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50', path === to ? 'bg-accent text-foreground' : 'text-muted-foreground')}>
          <Icon className="size-[18px]" />
        </Link>
      ))}
    </div>
  )
}

export function ConversationList() {
  const { t } = useTranslation()
  const q = useConversations()
  if (q.isPending) return <ListSkeleton rows={5} />
  if (q.isError) return <ErrorState onRetry={() => q.refetch()} />
  if (!q.data.length)
    return (
      <EmptyState
        title={t('chat.empty')}
        detail={t('onboard.newHint')}
        action={<Link to="/projects/new" className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 text-[15px] font-medium text-primary-foreground"><FolderPlus className="size-[18px]" />{t('home.newProject')}</Link>}
      />
    )
  return (
    <ul className="py-1">
      {q.data.map((c) => (
        <li key={c.id}>
          <ConversationRow c={c} />
        </li>
      ))}
    </ul>
  )
}

function ConversationRow({ c }: { c: Conversation }) {
  const { t } = useTranslation()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const link =
    c.kind === 'inbox'
      ? ({ to: '/inbox' } as const)
      : c.kind === 'pm'
        ? ({ to: '/p/$pid/pm', params: { pid: c.projectId! } } as const)
        : ({ to: '/p/$pid/group', params: { pid: c.projectId! } } as const)
  const bots = useAllBots()
  const team = (bots.data ?? []).filter((b) => b.projectId === c.projectId && !b.deleted)
  const pm = team.find((b) => b.role === 'pm')
  const href = c.kind === 'inbox' ? '/inbox' : `/p/${c.projectId}/${c.kind}`
  const active = path === href
  const title = c.kind === 'inbox' ? t('home.inboxTitle') : c.kind === 'pm' ? t('home.pmTitle', { project: c.title }) : t('home.groupTitle', { project: c.title })

  return (
    <Link {...link} className={cn('flex items-center gap-3 px-4 py-3 outline-none hover:bg-accent focus-visible:bg-accent active:bg-accent', active && 'bg-accent')}>
      {c.kind === 'group' ? (
        <GroupIcon bots={team} />
      ) : c.kind === 'pm' && pm ? (
        <BotAvatar role="pm" seed={pm.avatar.seed} shape={pm.avatar.shape} mood={moodOf(pm)} size={48} />
      ) : (
        <BotAvatar role="inbox" seed={9} shape="squircle" size={48} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{title}</span>
          {c.at > 0 && <TimeAgo at={c.at} />}
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{c.preview}</span>
          {c.pending > 0 && (
            <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">{t('home.pending', { count: c.pending })}</span>
          )}
          {c.pending === 0 && c.unread > 0 && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-medium text-primary-foreground tabular-nums">{c.unread}</span>
          )}
        </div>
      </div>
    </Link>
  )
}

/** A group's icon: its first four members in a 2x2 grid, like a group chat avatar. */
function GroupIcon({ bots }: { bots: Bot[] }) {
  const four = bots.filter((b) => b.role !== 'pm').concat(bots.filter((b) => b.role === 'pm')).slice(0, 4)
  return (
    <span aria-hidden className="grid size-12 shrink-0 grid-cols-2 place-items-center gap-0.5 rounded-2xl bg-muted p-1">
      {four.map((b) => (
        <BotAvatar key={b.id} role={b.role} seed={b.avatar.seed} shape={b.avatar.shape} mood={b.status === 'offline' ? 'offline' : 'idle'} size={18} />
      ))}
    </span>
  )
}
