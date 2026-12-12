import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useRouterState } from '@tanstack/react-router'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { Boxes, Clock, ChevronDown, ChevronRight, CircleAlert, PanelLeft, Plus, Search, SlidersHorizontal, Zap, Inbox, MoreHorizontal, MessageCircle, Server, Settings, TriangleAlert } from 'lucide-react'
import { queueText } from '@/lib/queue'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Pill, EmptyState, ListSkeleton, ErrorState, TimeAgo } from '@/components/common'
import { BotSheet, MemberSheet } from '@/components/bot'
import { useMe, useAllBots, useConversations, useProjects, useProjectActivity } from '@/lib/queries'
import { OverviewContext, useOverview } from '@/lib/overview'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Input } from '@/components/ui/input'
import { BotAvatar, InboxAvatar, MemberAvatar, TeamAvatar } from '@/components/bot/avatar'
import { useUi } from '@/store/ui'
import './sidebar.css'
import { useIsDesktop } from '@/lib/use-desktop'

const tabs = [
  { to: '/', key: 'chats', icon: MessageCircle },
  { to: '/inbox', key: 'inbox', icon: Inbox },
  { to: '/spaces', key: 'spaces', icon: Server },
  { to: '/settings', key: 'settings', icon: Settings },
] as const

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
  const [collapsed, setCollapsed] = useState(false)
  const desktop = useIsDesktop()
  const pressed = useRef<HTMLElement | null>(null)
  function clearPress() {
    pressed.current?.removeAttribute('data-touch-pressed')
    pressed.current = null
  }

  // Browsers may defer :active while distinguishing a tap from scrolling.
  function press(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return
    clearPress()
    if (!(event.target instanceof Element)) return
    const target = event.target.closest<HTMLElement>('button, a[href], summary, [role=button], [role=menuitem], [role=option]')
    if (!target || target.matches(':disabled, [aria-disabled=true]')) return
    pressed.current = target
    target.setAttribute('data-touch-pressed', '')
  }

  if (desktop) {
    return (
      <Group orientation="horizontal" className="h-dvh">
        {!collapsed && <Panel defaultSize={310} minSize={284} maxSize={400}>
          <ConversationList onToggle={() => setCollapsed(true)} />
        </Panel>}
        {!collapsed && <Separator className="w-1 hover:bg-ring/40 focus-visible:bg-ring/60" />}
        <Panel className="min-w-0">
          <main className="flex h-dvh overflow-hidden bg-sidebar">
            {collapsed && <Button size="icon-touch" variant="ghost" aria-label="展开项目导航" onClick={() => setCollapsed(false)}><PanelLeft /></Button>}
            <div className="min-w-0 flex-1 overflow-y-auto bg-background">{children}</div>
          </main>
        </Panel>
        <BotSheet />
        <MemberSheet />
      </Group>
    )
  }

  return (
    <div
      className="mobile-shell flex h-dvh flex-col"
      onPointerDownCapture={press}
      onPointerUpCapture={clearPress}
      onPointerCancelCapture={clearPress}
      onPointerLeave={clearPress}
    >
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto [&>*]:shrink-0">{children}</main>
      <TabBar path={path} />
      <BotSheet />
      <MemberSheet />
    </div>
  )
}

function TabBar({ path }: { path: string }) {
  const { t } = useTranslation()
  // Projects, tasks and prototypes belong to Messages, including project settings.
  const section = tabs.find(tab => tab.to !== '/' && (path === tab.to || path.startsWith(tab.to + '/')))?.to ?? '/'
  return (
    <nav aria-label="主导航" className="pb-safe relative z-30 shrink-0 border-t bg-background">
      <ul className="grid grid-cols-4 gap-2">
        {tabs.map(({ to, key, icon: Icon }) => {
          const active = section === to
          return (
            <li key={to}>
              <Link to={to} activeOptions={{ exact: true }} className={cn('flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] outline-none focus-visible:bg-accent', active ? 'text-primary' : 'text-muted-foreground')} aria-current={active ? 'page' : undefined}>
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

function SearchBox({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="rail-search">
      <Search aria-hidden />
      <Input id={id} aria-label={label} placeholder={label + '…'} type="search" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}


export function ConversationList({ onToggle }: { onToggle?: () => void }) {
  const openBot = useUi(s => s.openBot)
  const [query, setQuery] = useState('')
  const [onlyActive, setOnlyActive] = useState(false)
  const [expandedById, setExpanded] = useState<Record<string, boolean>>({})
  const conversations = useConversations()
  const activity = useProjectActivity(conversations.data?.flatMap(c => c.kind === 'group' && c.projectId ? [c.projectId] : []) ?? [])
  const bots = useAllBots().data?.filter(b => !b.deleted) ?? []
  const user = useMe().data?.user ?? ''
  const path = useRouterState({ select: s => s.location.pathname })
  if (conversations.isPending) return <ListSkeleton rows={5} />
  if (conversations.isError) return <ErrorState onRetry={() => conversations.refetch()} />
  const inbox = conversations.data.find(c => c.kind === 'inbox')
  const projects = conversations.data.flatMap(group => {
    const id = group.projectId
    if (!id || group.kind !== 'group') return []
    const pm = conversations.data.find(c => c.projectId === id && c.kind === 'pm')
    const team = bots.filter(b => b.projectId === id)
    const { running, queued } = activity.get(id) ?? {}
    const blocked = team.filter(b => b.status === 'stuck').length
    const name = group.title
    const matches = [name, pm?.preview, group.preview, ...team.map(b => b.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    if (!matches || (onlyActive && !running)) return []
    return [{ id, name, pm, team, running, queued, blocked, unread: group.unread }]
  })
  const abnormal = bots.filter(b => b.status === 'offline' || b.status === 'stuck').length
  return (
    <aside className="rail-sidebar" aria-label="项目导航">
      <div className="rail-side-top">
        <div className="rail-brand">
          <div><Boxes aria-hidden /> <span>Cadora</span></div>
          {onToggle && <Button variant="ghost" size="icon" aria-label="收起项目导航" onClick={onToggle}><PanelLeft /></Button>}
        </div>
        <div className="rail-side-search">
          <SearchBox id="project-search" label="搜索项目、消息或 Agent" value={query} onChange={setQuery} />
          <Button size="icon" variant="outline" aria-label="只看运行中的项目" aria-pressed={onlyActive} onClick={() => setOnlyActive(!onlyActive)}><SlidersHorizontal /></Button>
        </div>
      </div>
      <nav className="rail-side-scroll">
        <Link to="/inbox" className="rail-inbox">
          <InboxAvatar size={24} />
          <span className="rail-inbox-label"><strong>公共收件箱 <span>(Shared Inbox)</span></strong><small>跨项目待办、验收、异常通知</small></span>
          {!!inbox?.pending && <Pill tone="warning" className="rail-notice tabular-nums">{inbox.pending} 项待处理</Pill>}
        </Link>
        <section className="rail-projects" aria-labelledby="projects-label">
          <div className="rail-project-heading">
            <h2 id="projects-label">项目与智能体 <span>(PROJECTS &amp; AGENTS)</span></h2>
            <Button size="icon" variant="ghost" aria-label="新建项目" render={<Link to="/projects/new" />}><Plus /></Button>
          </div>
          {projects.length === 0 && <EmptyState title="没有匹配的项目" detail="换个关键词或新建项目" />}
          {projects.map((project, index) => {
            const expanded = Boolean(query) || (expandedById[project.id] ?? (index < 2 || path.startsWith(`/p/${project.id}/`)))
            const pm = project.team.find(b => b.role === 'pm')
            const Chevron = expanded ? ChevronDown : ChevronRight
            return (
              <div className="rail-project" key={project.id}>
                <button type="button" className="rail-project-title" aria-expanded={expanded} onClick={() => {
                  if (query) setQuery('')
                  setExpanded(current => ({ ...current, [project.id]: !expanded }))
                }}>
                  <Chevron aria-hidden /><strong>{project.name}</strong>
                  {!expanded && <span className="rail-project-dot" aria-hidden />}
                </button>
                {expanded && <>
                  <div className="rail-conversation">
                    <Link className="rail-nav-row" to="/p/$pid/pm" params={{ pid: project.id }}>
                      {pm ? <MemberAvatar bot={pm} size={30} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={30} />}
                      <span className="rail-row-text"><strong>{pm?.name || 'PM Bot'}</strong><small>{project.pm?.preview || '讨论需求与拆解任务'}</small></span>
                      <span className="rail-row-end">{!!project.pm?.at && <TimeAgo at={project.pm.at} />}{project.blocked > 0 && <Pill tone="destructive" icon={CircleAlert} className="rail-notice">{project.blocked} 阻塞</Pill>}</span>
                    </Link>
                    {pm && <Button size="icon-touch" variant="ghost" aria-label="查看 PM 详情" onClick={() => openBot(pm.id)}><MoreHorizontal /></Button>}
                  </div>
                  <div className="rail-conversation">
                    <Link className="rail-nav-row" to="/p/$pid/group" params={{ pid: project.id }}>
                      <span className="relative flex shrink-0">
                        <TeamAvatar team={project.team} />
                        {project.unread > 0 && <span aria-label={`${project.unread} 条未读`} className="absolute -end-1 -top-1 size-2 rounded-full bg-primary" />}
                      </span>
                      <span className="rail-row-text"><strong>{project.name.split(' · ')[0]} · 项目组</strong><small>Swarm 群聊 · {project.team.filter(b => b.status !== 'offline').length} 个智能体在线</small></span>
                      <span className="rail-row-end">
                        {project.blocked > 0 && <Pill tone="destructive" icon={CircleAlert} className="rail-notice">{project.blocked} 阻塞</Pill>}
                        {project.running !== undefined && <Pill tone="info" className="rail-notice"><Zap aria-hidden /> {project.running} 运行中</Pill>}
                      </span>
                    </Link>
                    <Button size="icon-touch" variant="ghost" aria-label="项目设置" render={<Link to="/p/$pid/settings" params={{ pid: project.id }} />}><Settings /></Button>
                  </div>
                  {project.queued?.map(task => (
                    <Link key={task.id} className="rail-nav-row text-[13px] tabular-nums [overflow-wrap:anywhere]"
                      to="/p/$pid/task/$tid" params={{ pid: project.id, tid: task.id }}>
                      <Clock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{task.id} {task.title}</span>
                        <span className="text-muted-foreground">{queueText(task)}</span>
                      </span>
                    </Link>
                  ))}
                </>}
              </div>
            )
          })}
        </section>
      </nav>
      <div className="rail-user">
        <span className="rail-user-avatar"><Avatar className="size-8"><AvatarFallback>{user.slice(0,2).toUpperCase()}</AvatarFallback></Avatar><span aria-hidden /></span>
        <span className="rail-row-text"><strong>{user}</strong><small>Swarm · {bots.length - abnormal} 正常 / {abnormal} 异常</small></span>
        <Button size="icon" variant="ghost" className="rail-spaces" aria-label="空间" render={<Link to="/spaces" />}><Server /></Button>
        <Button size="icon" variant="ghost" className="rail-settings" aria-label="用户与外观设置" render={<Link to="/settings" />}><Settings /></Button>
      </div>
    </aside>
  )
}
