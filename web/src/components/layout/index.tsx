import { projectSlots, useSlotSnapshot } from '@/lib/slots'
import { Fragment, useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, trimPathRight, useParams, useRouterState } from '@tanstack/react-router'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { BookOpen, Boxes, ChevronDown, ChevronRight, Columns3, MessageCircle, PanelLeft, Plus, RotateCw, Search, Server, Settings, SlidersHorizontal, X } from 'lucide-react'
import { NavigationProvider } from './menu'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { Action, Control, EmptyState } from '@/components/patterns'
import { ListSkeleton } from '@/components/common'
import { BotSheet, MemberSheet } from '@/components/bot'
import { DegradedNotice } from './degraded-notice'
import { ContentErrorBoundary } from './content-error'
import { MobileTabBar, isTabPath } from './tab-bar'
import { useMe, useAllBots, useConversations, useProjects } from '@/lib/queries'
import { formatActivityCount } from '@/lib/queue'
import { CurrentProject, OverviewContext, useOverview, useOverviewSegment } from '@/lib/overview'
import { Skeleton } from '@/components/ui/skeleton'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BotAvatar, InboxAvatar, MemberAvatar, PmUnreadDot, TeamAvatar } from '@/components/bot/avatar'
import './sidebar.css'
import { useIsDesktop } from '@/lib/use-desktop'
import { demoStorageKey, isDemoEntry } from '@/mock/config'
import { isMock } from '@/lib/backend'

export function AppShell({ children }: { children: ReactNode }) {
  const path = useRouterState({ select: (s) => trimPathRight(s.location.pathname) })
  const routeProject = useParams({ strict: false, select: (params) => params.pid })
  // Inbox and spaces are global segments. Any existing project can supply them.
  const needsGlobalSegments = path === '/inbox' || path === '/spaces'
  const demoProject = isMock && routeProject
  const projects = useProjects(needsGlobalSegments || !!demoProject)
  const projectId = routeProject ?? (needsGlobalSegments ? projects.data?.[0]?.id : undefined)
  const query = useOverview(projectId)
  return (
    <OverviewContext.Provider value={{ projectId, waitingForProject: needsGlobalSegments && projects.isPending, query }}>
      <ShellLayout>
        {/* The demo checks the project only once the list is back; until then the page renders (header first) as usual. */}
        {demoProject && projects.data && !projects.data.some(p => p.id === demoProject) ? (
          <EmptyState key={demoProject} scope="page" reason="new" title="此项目没有演示数据" detail="请选择其他项目"
            action={{ variant: 'secondary', render: <Link to="/" />, nativeButton: false, children: '返回项目列表' }}
          />
        ) : <Fragment key={demoProject || undefined}>{children}</Fragment>}
      </ShellLayout>
    </OverviewContext.Provider>
  )
}

const preference = demoStorageKey('cadora.sidebar.collapsed')
const lastProject = demoStorageKey('cadora.sidebar.project')

function ShellLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const path = useRouterState({ select: (s) => trimPathRight(s.location.pathname) })
  const desktop = useIsDesktop('(min-width: 769px)')
  const showMobileTabs = !desktop && isTabPath(path)
  const drawerTitle = useRef<HTMLHeadingElement>(null)
  const pressed = useRef<HTMLElement | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(preference) === 'true' } catch { return false }
  })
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
  function resize(value: boolean) {
    setCollapsed(value)
    try { localStorage.setItem(preference, String(value)) } catch { /* Private browsing */ }
  }
  const pid = useParams({ strict: false, select: params => params.pid })
  // Keep project shortcuts stable across reloads of global pages in this tab.
  const [recent, setRecent] = useState(() => {
    try { return pid ?? sessionStorage.getItem(lastProject) ?? undefined } catch { return pid }
  })
  if (pid && pid !== recent) setRecent(pid)
  useEffect(() => {
    if (!pid) return
    try { sessionStorage.setItem(lastProject, pid) } catch { /* Private browsing */ }
  }, [pid])
  if (desktop && drawer) setDrawer(false)

  useEffect(() => {
    if (!drawer) return
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (!meta) return
    const previous = meta.content
    meta.content = getComputedStyle(document.documentElement).getPropertyValue('--sidebar').trim()
    return () => { meta.content = previous }
  }, [drawer])

  const search = useCallback(() => {
    if (desktop) resize(false)
    else setDrawer(true)
    requestAnimationFrame(() => document.getElementById('project-search')?.focus())
  }, [desktop])

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.repeat || event.isComposing || event.shiftKey || document.querySelector('[role=dialog]')) return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && !event.altKey && key === 'k') {
        event.preventDefault()
        search()
      } else if (desktop && event.altKey && !event.ctrlKey && !event.metaKey) {
        const code = event.code.replace('Digit', '')
        const target = Array.from(document.querySelectorAll<HTMLElement>('.rail-sidebar [data-key]')).find(el => el.dataset.key === code)
        if (target) {
          event.preventDefault()
          target.click()
        }
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [desktop, search])

  const nav = <ConversationList current={pid ?? recent} compact={desktop && collapsed} mobile={!desktop}
    onSearch={search} onToggle={() => desktop ? resize(!collapsed) : setDrawer(false)}
    onNavigate={() => setDrawer(false)} />
  const demoNotice = isDemoEntry && (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 border-b bg-muted px-4 text-xs font-medium text-muted-foreground">
      {t('login.demo')}
      {import.meta.env.VITE_DATA !== 'mock' && <a href="./" className="inline-flex min-h-11 items-center rounded-sm text-foreground underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 sm:pointer-fine:min-h-7">退出演示</a>}
    </div>
  )

  return <>
    {desktop ? (
      <div className="flex h-dvh flex-col overflow-hidden bg-sidebar">
        {demoNotice}
        <DegradedNotice />
        <div className="flex min-h-0 flex-1">
          {collapsed && nav}
          <Group orientation="horizontal" className="min-w-0 flex-1">
            {!collapsed && <Panel defaultSize={316} minSize={300} maxSize={400}>{nav}</Panel>}
            {!collapsed && <Separator className="w-1 hover:bg-ring/40 focus-visible:bg-ring/60" />}
            <Panel id="content" className="min-w-0">
              <main className="relative h-full min-w-0 overflow-y-auto bg-background lg:[scrollbar-gutter:stable] lg:[scrollbar-width:thin]">
                <CurrentProject.Provider value={pid ?? recent}><ContentErrorBoundary resetKey={path}>{children}</ContentErrorBoundary></CurrentProject.Provider>
              </main>
            </Panel>
          </Group>
        </div>
      </div>
    ) : (
      <NavigationProvider open={() => setDrawer(true)}>
        <div
          className={cn('flex h-dvh min-w-0 flex-col', showMobileTabs && 'tab-shell')}
          onPointerDownCapture={press}
          onPointerUpCapture={clearPress}
          onPointerCancelCapture={clearPress}
          onPointerLeave={clearPress}
        >
          {demoNotice}
          <DegradedNotice />
          <main className="relative min-h-0 flex-1 overflow-y-auto">
            <ContentErrorBoundary resetKey={path}>{children}</ContentErrorBoundary>
          </main>
          {showMobileTabs && <MobileTabBar />}
        </div>
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent initialFocus={drawerTitle} side="left" showCloseButton={false} className="w-[min(330px,88vw)]! gap-0 bg-sidebar data-starting-style:-translate-x-full! data-ending-style:-translate-x-full! motion-reduce:transition-none">
            <SheetTitle ref={drawerTitle} tabIndex={-1} className="sr-only">项目导航</SheetTitle>
            {nav}
          </SheetContent>
        </Sheet>
      </NavigationProvider>
    )}
    <BotSheet />
    <MemberSheet />
  </>
}

type NavigationProps = {
  current?: string
  compact: boolean
  mobile: boolean
  onSearch: () => void
  onToggle: () => void
  onNavigate: () => void
}

function ConversationList({ current, compact, mobile, onSearch, onToggle, onNavigate }: NavigationProps) {
  const { t } = useTranslation()
  const desktopWorkbench = useIsDesktop()
  const [query, setQuery] = useState('')
  const [onlyActive, setOnlyActive] = useState(false)
  const [expandedById, setExpanded] = useState<Record<string, boolean>>({})
  const conversations = useConversations()
  const groups = conversations.data?.filter(c => c.kind === 'group' && c.projectId) ?? []
  const bots = useAllBots().data?.filter(b => !b.deleted) ?? []
  const user = useMe().data?.user ?? ''
  const location = useRouterState({ select: s => s.location })
  const board = new URLSearchParams(location.searchStr).get('tab') === 'board'
  const routeKey = `${location.pathname}?board=${board ? '1' : '0'}`
  const [lastRouteKey, setLastRouteKey] = useState(routeKey)
  if (routeKey !== lastRouteKey) {
    setLastRouteKey(routeKey)
    if (query) setQuery('')
    if (onlyActive) setOnlyActive(false)
  }
  const selected = groups.find(c => c.projectId === current) ?? groups[0]
  const visibleGroups = compact ? (selected ? [selected] : []) : groups
  const spaces = useSlotSnapshot()
  const activity = new Map(visibleGroups.map(c => [c.projectId!, projectSlots(spaces.data, bots, c.projectId!)]))
  const coldError = conversations.isError && conversations.data === undefined
  const pending = useOverviewSegment('inbox')?.data?.length ?? conversations.data?.find(c => c.kind === 'inbox')?.pending ?? 0
  const badge = <span className="rail-pending tabular-nums" aria-label={`${pending} 项待处理`}>{pending > 99 ? '99+' : pending}</span>
  const pendingBadge = pending > 0 && (compact ? badge : (
    <Tooltip>
      <TooltipTrigger render={badge} />
      <TooltipContent>{pending} 项待处理</TooltipContent>
    </Tooltip>
  ))
  const term = query.trim().toLowerCase()
  const projects = visibleGroups.filter(c => compact || (!onlyActive || activity.get(c.projectId!)?.running) && (!term || [
    c.title, ...bots.filter(b => b.projectId === c.projectId).map(b => b.name),
    ...conversations.data!.filter(item => item.projectId === c.projectId).map(item => item.preview),
  ].join(' ').toLowerCase().includes(term)))
  const abnormal = bots.filter(b => b.status === 'offline' || b.status === 'stuck').length
  function hint(name: string, code: string) {
    const shortcut = code === 'BracketLeft' ? '[' : code
    return {
      'aria-label': compact ? name + ' ⌥' + shortcut : name,
      'data-icon-only': compact || undefined,
      'data-key': code,
    }
  }
  const close = mobile ? '关闭项目导航' : compact ? '展开项目导航' : '收起项目导航'
  const toggle = <Action variant="ghost" iconOnly aria-label={compact ? close + ' ⌥[' : close} data-key="BracketLeft" onClick={onToggle}>{mobile ? <X /> : <PanelLeft />}</Action>
  return (
    <aside className={cn('rail-sidebar', compact && 'rail-compact')} aria-label="项目导航"
      onClick={event => {
        if (!(event.target as Element).closest('a')) return
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          setQuery('')
          setOnlyActive(false)
        }
        onNavigate()
      }}>
      <div className="rail-side-top">
        {compact ? <>
          {toggle}
          <Action variant="ghost" iconOnly aria-label="搜索 ⌘K" onClick={onSearch}><Search /></Action>
        </> : <>
          <div className="rail-brand">
            {desktopWorkbench ? <Link to="/" aria-label="Cadora 工作台"><Boxes aria-hidden />Cadora</Link> : <div><Boxes aria-hidden />Cadora</div>}
            {toggle}
          </div>
          <div className="flex items-center gap-2">
            <div className="rail-search">
              <Search aria-hidden />
              <Control kind="input" id="project-search" aria-label="搜索项目、消息或 Agent" placeholder="搜索项目、消息…" type="search" className={cn('ps-[calc(var(--ui-space-20)+var(--ui-space-12))]', !mobile && !query ? 'pe-[calc(var(--ui-space-24)+var(--ui-space-12))]' : 'pe-[var(--ui-space-8)]')} value={query} onChange={event => setQuery(event.target.value)} />
              {!mobile && !query && <kbd className="pointer-events-none absolute end-3 text-xs">⌘K</kbd>}
            </div>
            <Action variant="secondary" iconOnly data-pattern-label="toggle" aria-label="只看运行中的项目" aria-pressed={onlyActive} onClick={() => setOnlyActive(!onlyActive)}><SlidersHorizontal /></Action>
          </div>
        </>}
      </div>
      <nav className="rail-side-scroll">
        <Link to="/inbox" className="rail-inbox" {...hint(compact && pending ? `公共收件箱 · ${pending} 项待处理` : '公共收件箱', '1')}>
          <InboxAvatar size={24} />
          {compact ? pendingBadge : (
            <span className="rail-inbox-label">
              <span className="rail-inbox-head">
                <strong>公共收件箱</strong>
                {pendingBadge}
              </span>
              <small className="truncate">跨项目待办、验收、异常通知</small>
            </span>
          )}
        </Link>
        <section className="rail-projects" aria-label="项目与智能体">
          {!compact && <div className="rail-project-heading">
            <h2>项目与智能体</h2>
            <Action variant="ghost" iconOnly aria-label="新建项目" nativeButton={false} render={<Link to="/projects/new" />}><Plus /></Action>
          </div>}
          {conversations.isPending && (compact ? <Skeleton className="mx-auto w-(--ui-space-16)" /> : <ListSkeleton rows={4} />)}
          {coldError && (compact
            ? <Action variant="ghost" iconOnly aria-label="重新加载项目" busy={conversations.isFetching} onClick={() => conversations.refetch()}><RotateCw /></Action>
            : <p className="px-2 py-4 text-[13px] text-muted-foreground">{t('state.sidebarUnavailable')}</p>)}
          {!conversations.isPending && !coldError && !projects.length && !compact &&
            <EmptyState scope="rail" reason={term || onlyActive ? 'filtered' : 'new'} title="没有匹配的项目"
              action={term || onlyActive ? { size: 'compact', children: '清除筛选', onClick: () => { setQuery(''); setOnlyActive(false) } } : undefined}
            />}
          {projects.map(project => {
            const pid = project.projectId!
            const name = project.title.split(' · ')[0]
            const team = bots.filter(b => b.projectId === pid)
            const pm = team.find(b => b.role === 'pm')
            const unread = conversations.data?.some(c => c.kind === 'pm' && c.projectId === pid && c.unread > 0) ?? false
            const { running, queued } = activity.get(pid) ?? {}
            const count = formatActivityCount({ running, queued })
            const expanded = compact || term || (expandedById[pid] ?? project === selected)
            const Chevron = expanded ? ChevronDown : ChevronRight
            const group = location.pathname === '/p/' + pid + '/group'
            const task = location.pathname.startsWith('/p/' + pid + '/task/')
            const inTeam = group || task || location.pathname === `/p/${pid}/knowledge` || location.pathname === `/p/${pid}/automations`
            const navHint = (label: string, key: string) => project === selected ? hint(label, key) : {}
            return (
              <div className="rail-project" key={pid}>
                {!compact && <button type="button" className="rail-project-title" aria-expanded={!!expanded} onClick={() => {
                  setQuery('')
                  setExpanded(prev => ({ ...prev, [pid]: !expanded }))
                }}>
                  <Chevron aria-hidden /><strong>{name}</strong>
                </button>}
                {expanded && <>
                  <Link className="rail-nav-row rail-pm relative" to="/p/$pid/pm" params={{ pid }} {...navHint(unread ? 'PM，有未读消息' : 'PM', '2')}>
                    {pm ? <MemberAvatar bot={pm} size={24} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={24} />}
                    {!compact && <span className="truncate">{pm?.name || 'PM'}</span>}
                    {unread && (compact ? <span className="absolute end-0 flex"><PmUnreadDot /></span> : <PmUnreadDot />)}
                  </Link>
                  {compact && <>
                    <Link className="rail-nav-row" to="/p/$pid/group" params={{ pid }} search={{}} activeOptions={{ exact: true }}
                      data-selected={group && !board} {...navHint('群聊', '3')}>
                      <MessageCircle />
                    </Link>
                    <Link className="rail-nav-row" to="/p/$pid/group" params={{ pid }} search={{ tab: 'board' }}
                      data-selected={group && board || task} {...navHint('看板', '4')}>
                      <Columns3 />
                    </Link>
                    <Link className="rail-nav-row" to="/p/$pid/knowledge" params={{ pid }} {...navHint('项目知识', '5')}>
                      <BookOpen />
                    </Link>
                  </>}
                  <Link className="rail-nav-row rail-team" to="/p/$pid/group" params={{ pid }} search={{}}
                    data-selected={(!compact && inTeam) || location.pathname === `/p/${pid}/settings`} {...navHint(name + ' · 项目组', '6')}>
                    <span className="relative flex shrink-0">
                      {team.length ? <TeamAvatar team={team} size={24} /> : <Boxes className="size-6" />}
                      {compact && !!running && <span className="rail-running" aria-label="有任务运行中" />}
                    </span>
                    {!compact && <><span className="truncate">{name} · 项目组</span>
                      {count && <span className="rail-count tabular-nums">{count}</span>}</>}
                  </Link>
                </>}
              </div>
            )
          })}
        </section>
      </nav>
      <div className="rail-user">
        {!compact && <span className="rail-row-text"><strong>{user}</strong><small>Swarm · {bots.length - abnormal} 正常 / {abnormal} 异常</small></span>}
        <Link className="rail-tool" to="/spaces" {...hint('空间', '7')}><Server /></Link>
        <Link className="rail-tool" to="/settings" {...hint('设置', '8')}><Settings /></Link>
        <Link className="rail-user-avatar" to="/settings" {...hint('个人设置', '9')}>
          <Avatar className="size-8"><AvatarFallback>{user.slice(0,2).toUpperCase()}</AvatarFallback></Avatar>
        </Link>
      </div>
    </aside>
  )
}
