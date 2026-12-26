import { MotionFold } from '@/components/common/motion-fold'
import { staggerItem } from '@/lib/motion'
import { useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { UsersRound, ChevronDown, ChevronRight, Ellipsis, Plus, Search, Server } from 'lucide-react'
import { PageContainer } from '@/components/layout/page-container'
import { PageTopBar, PageTopBarAction } from '@/components/layout/page-top-bar'
import { ListSkeleton, ErrorState } from '@/components/common'
import { Action, Control, EmptyState, ListRow, Text } from '@/components/patterns'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { BotAvatar, MemberAvatar, PmUnreadDot, TeamAvatar } from '@/components/bot/avatar'
import { useAllBots, useConversations, useInbox, useProjects } from '@/lib/queries'
import { useUi } from '@/store/ui'
import { MembersPill } from '@/components/bot/members-pill'
import { inboxGroup } from '@/lib/inbox-groups'
import { cn } from '@/lib/utils'
import { MobileBotSlots } from '@/components/space/bot-slots'
import { useSlotSnapshot } from '@/lib/slots'
import { useIsDesktop } from '@/lib/use-desktop'
import type { Conversation } from '@/lib/types'
import { demoStorageKey } from '@/mock/config'

export default function HomePage() {
  const desktop = useIsDesktop()
  const sidebar = useIsDesktop('(min-width: 769px)')
  const wide = useIsDesktop('(min-width: 1280px)')
  return <Workbench desktop={desktop} sidebar={sidebar} wide={wide} />
}

/**
 * Cadora Iris 工作台「今天」: what waits on the person, counted with the inbox's own groups, and the first few
 * decisions. Everything links into the inbox, where the actions are.
 */
function TodayDesk() {
  const inbox = useInbox()
  const projects = useProjects()
  const bots = useAllBots().data?.filter(bot => !bot.deleted)
  const openMembers = useUi(s => s.openMembers)
  // The members panel is per project: open the one where most bots are working.
  const working = new Map<string, number>()
  for (const bot of bots ?? []) if (bot.status === 'working' && bot.projectId) working.set(bot.projectId, (working.get(bot.projectId) ?? 0) + 1)
  const busiest = [...working].sort((a, b) => b[1] - a[1])[0]?.[0]
  const items = inbox.data ?? []
  const decisions = items.filter(item => inboxGroup(item) === 'decisions').sort((a, b) => b.at - a.at)
  const exceptions = items.filter(item => inboxGroup(item) === 'exceptions').length
  const notices = items.length - decisions.length - exceptions
  if (!inbox.data) return null
  return (
    <aside aria-label="今天" className="grid content-start gap-(--ui-space-20)">
      <Link to="/inbox" className="grid gap-(--ui-space-4) rounded-(--ui-radius-card) border border-(--ui-border-primary)/30 bg-(--ui-user-bubble) p-(--ui-space-20) outline-offset-2 hover:opacity-(--ui-press-opacity) focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
        <span className="text-(length:--ui-text-card) font-semibold text-foreground">{decisions.length ? `${decisions.length} 件事等你拍板` : '没有等你拍板的事'}</span>
        <span className="text-(length:--ui-text-detail) text-muted-foreground">{exceptions || notices ? `另有 ${exceptions} 项异常、${notices} 条通知` : '收件箱已清空'}</span>
      </Link>
      {decisions.length > 0 && (
        <section aria-labelledby="today-decisions" className="grid gap-(--ui-space-12)">
          <h2 id="today-decisions" className="text-(length:--ui-text-card) font-semibold">等你拍板</h2>
          <ul className="grid gap-(--ui-space-8)">
            {decisions.slice(0, 4).map(item => {
              const project = projects.data?.find(p => p.id === item.projectId)?.name
              const summary = item.detail?.trim().split(/\r?\n/, 1)[0]
              return (
                <li key={item.id}>
                  <Link to="/inbox" search={{ filter: 'decisions' }} className="grid gap-(--ui-space-4) rounded-(--ui-radius-card) bg-card px-(--ui-space-16) py-(--ui-space-12) shadow-(--ui-shadow-card) outline-offset-2 hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
                    <span className="truncate text-(length:--ui-text-2) font-semibold text-foreground" title={item.title}>{item.title}</span>
                    <span className="truncate text-(length:--ui-text-detail) text-(--ui-ink-3)">{[project, summary].filter(Boolean).join(' · ')}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {bots && bots.length > 0 && (
        <section aria-labelledby="today-team" className="grid justify-items-start gap-(--ui-space-12)">
          <h2 id="today-team" className="text-(length:--ui-text-card) font-semibold">团队动态</h2>
          <MembersPill team={bots} onClick={() => openMembers(busiest || bots[0]?.projectId || '')} />
        </section>
      )}
    </aside>
  )
}

const collapsedKey = demoStorageKey('cadora.home.collapsed')

function readCollapsed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(collapsedKey) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch { return [] }
}

/** Today → 14:05, yesterday → 昨天, this year → 3/12, older → 2025/3/12. */
function formatUpdated(at: number, now = new Date()) {
  const date = new Date(at)
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(now) - day(date)) / 86_400_000)
  if (diff <= 0) return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (diff === 1) return '昨天'
  const md = `${date.getMonth() + 1}/${date.getDate()}`
  return date.getFullYear() === now.getFullYear() ? md : `${date.getFullYear()}/${md}`
}

function Workbench({ desktop, sidebar, wide }: { desktop: boolean; sidebar: boolean; wide: boolean }) {
  const conversations = useConversations()
  const bots = useAllBots().data?.filter(b => !b.deleted)
  const { q: query = '' } = useSearch({ from: '/' })
  const navigate = useNavigate({ from: '/' })
  const [searchOpen, setSearching] = useState(false)
  const searching = searchOpen || Boolean(query)
  const setQuery = (q: string) => {
    void navigate({ search: { q: q || undefined }, replace: true })
  }
  const searchInput = useRef<HTMLInputElement>(null)
  const desktopSearchButton = useRef<HTMLButtonElement>(null)
  const restoreMenuFocus = useRef(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)

  function toggle(pid: string) {
    const next = collapsed.includes(pid) ? collapsed.filter(id => id !== pid) : [...collapsed, pid]
    setCollapsed(next)
    try { localStorage.setItem(collapsedKey, JSON.stringify(next)) } catch { /* Private browsing */ }
  }
  function closeSearch() {
    restoreMenuFocus.current = true
    if (desktop) desktopSearchButton.current?.focus()
    setSearching(false)
    setQuery('')
  }

  const list = conversations.data ?? []
  const groups = list.filter(c => c.kind === 'group' && c.projectId)
  const slots = useSlotSnapshot()
  const term = query.trim().toLowerCase()
  const projects = groups.map(group => {
    const pid = group.projectId!
    return { pid, name: group.title.split(' · ')[0], group, pm: list.find(c => c.kind === 'pm' && c.projectId === pid) }
  }).filter(p => !term || [p.name, p.group.preview, p.pm?.preview ?? ''].join(' ').toLowerCase().includes(term))

  const search = searching && (
    <Control kind="input" ref={searchInput} autoFocus type="search" className="max-w-sm" aria-label="搜索项目或消息" placeholder="搜索项目或消息"
      value={query} onChange={event => { setSearching(true); setQuery(event.target.value) }}
      onKeyDown={event => { if (event.key === 'Escape') closeSearch() }} />
  )
  const action = searching ? <PageTopBarAction onClick={closeSearch}>取消</PageTopBarAction> : (
    <DropdownMenu>
      <DropdownMenuTrigger render={<PageTopBarAction aria-label="工作台操作" ref={button => {
        if (button && restoreMenuFocus.current) {
          restoreMenuFocus.current = false
          button.focus()
        }
      }} />}>
        <Ellipsis aria-hidden />操作
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36">
        <DropdownMenuItem onClick={() => setSearching(true)}><Search aria-hidden />搜索</DropdownMenuItem>
        <DropdownMenuItem render={<Link to="/spaces" />}><Server aria-hidden />空间</DropdownMenuItem>
        <DropdownMenuItem render={<Link to="/projects/new" />}><Plus aria-hidden />新建项目</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <div className="workbench min-h-svh lg:min-h-full">
      <div className={desktop ? 'sticky top-0 z-20 bg-background' : undefined}>
        <PageTopBar
          desktop={desktop || sidebar}
          title="工作台"
          project={desktop ? undefined : 'Cadora'}
          subtitle={desktop ? '查看项目、智能体与最近消息' : undefined}
          action={desktop ? (
            <div className="flex items-center gap-2">
              <Action variant="ghost" size="compact" nativeButton={false} render={<Link to="/spaces" />}>
                <Server />空间
              </Action>
              <Action ref={desktopSearchButton} type="button" variant="ghost" size="compact" iconOnly aria-label="搜索" onClick={() => setSearching(true)}>
                <Search />
              </Action>
              <Action variant="primary" size="compact" iconOnly aria-label="新建项目" nativeButton={false} render={<Link to="/projects/new" />}>
                <Plus />
              </Action>
            </div>
          ) : (sidebar && searching ? <>{search}{action}</> : action)}
          search={desktop || sidebar ? undefined : search}
        />
        {desktop && searching && <div className="reading-width flex items-center gap-2 border-b py-2">
          {search}
          <Action variant="ghost" size="compact" onClick={closeSearch}>取消</Action>
        </div>}
      </div>
      <PageContainer variant={wide ? 'wide' : 'reading'} className={wide ? 'grid grid-cols-[minmax(0,1fr)_var(--ui-card-w-compact)] items-start gap-(--ui-space-24)' : 'space-y-5'}>
      <div className={cn(wide && 'grid content-start gap-(--ui-space-12)')}>
        {wide && <div className="flex items-center justify-between gap-(--ui-space-12) pb-(--ui-space-4)">
          <h2 className="text-(length:--ui-text-1) font-semibold">最近对话</h2>
          <Action variant="ghost" size="compact" nativeButton={false} render={<Link to="/projects/new" />}><Plus />接入新项目</Action>
        </div>}
        {conversations.isPending && <ListSkeleton rows={4} />}
        {conversations.isError && conversations.data === undefined && <ErrorState onRetry={() => conversations.refetch()} />}
        {conversations.data && !groups.length &&
          <EmptyState scope="section" reason="new" title="还没有项目"
            action={{ render: <Link to="/projects/new" />, nativeButton: false, children: '新建项目' }} />}
        {!!groups.length && !projects.length && <EmptyState scope="section" reason="filtered" title="没有匹配的项目或消息"
          action={{ onClick: () => { setQuery(''); searchInput.current?.focus() }, children: '清除搜索' }} />}
        {projects.map(({ pid, name, group, pm }, index) => {
          const open = !!term || !collapsed.includes(pid)
          const Chevron = open ? ChevronDown : ChevronRight
          const team = bots?.filter(b => b.projectId === pid)
          const pmBot = team?.find(b => b.role === 'pm')
          return (
            <section key={pid} aria-label={name} {...staggerItem(index)}
              className={cn(wide && 'rounded-(--ui-radius-card) bg-card p-(--ui-space-8) shadow-(--ui-shadow-card)')}>
              <div className="flex flex-wrap items-center gap-2">
                <ListRow interactive className="flex-1 text-start" render={<button type="button"
                  aria-expanded={open} aria-controls={`workbench-project-${pid}`} onClick={() => toggle(pid)} />}>
                  <Chevron aria-hidden className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                </ListRow>
                <MobileBotSlots pid={pid} title={name} spaces={slots.data} bots={team} />
              </div>
              <MotionFold open={open} id={`workbench-project-${pid}`}>
                <ul className="space-y-1">
                  <ConversationRow kind="pm" pid={pid} title="PM" conversation={pm}
                    avatar={pmBot ? <MemberAvatar bot={pmBot} size={40} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={40} />} />
                  <ConversationRow kind="group" pid={pid} title={`${name} · 项目组`} conversation={group}
                    avatar={team?.length ? <TeamAvatar team={team} size={44} /> : <UsersRound aria-hidden="true" className="size-11 rounded-full bg-muted p-2.5 text-muted-foreground" />} />
                </ul>
              </MotionFold>
            </section>
          )
        })}
      </div>
      {wide && <TodayDesk />}
      </PageContainer>
    </div>
  )
}

function ConversationRow({ kind, pid, title, conversation, avatar }: {
  kind: 'pm' | 'group'
  pid: string
  title: string
  conversation?: Conversation
  avatar: ReactNode
}) {
  const at = conversation?.at ?? 0
  const preview = conversation?.preview.trim()
  const link = kind === 'pm'
    ? <Link to="/p/$pid/pm" params={{ pid }} />
    : <Link to="/p/$pid/group" params={{ pid }} search={{}} />
  return (
    <li>
      <ListRow interactive render={link} data-testid="workbench-row" leading={avatar}
        label={<span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
          {at > 0 && <Text kind="meta" numeric render={<time dateTime={new Date(at).toISOString()}
            title={new Date(at).toLocaleString('zh-CN')} />} className="shrink-0">{formatUpdated(at)}</Text>}
        </span>}
        meta={<span className="flex items-center gap-2">
          <span className="truncate">{preview || '还没有消息'}</span>
          {kind === 'pm' && (conversation?.unread ?? 0) > 0 && <PmUnreadDot />}
        </span>}
      />
    </li>
  )
}
