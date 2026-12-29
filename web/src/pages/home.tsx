import { MotionFold } from '@/components/common/motion-fold'
import { staggerItem } from '@/lib/motion'
import { useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { UsersRound, ChevronDown, ChevronRight, Inbox, Search, SquarePen } from 'lucide-react'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { ListSkeleton, ErrorState } from '@/components/common'
import { Control, EmptyState, Field, FormOverlay, SwitchField } from '@/components/patterns'
import { BotAvatar, MemberAvatar, TeamAvatar } from '@/components/bot/avatar'
import { useAllBots, useConversations, useInbox, useProjects } from '@/lib/queries'
import { useUi } from '@/store/ui'
import { MembersPill } from '@/components/bot/members-pill'
import { inboxGroup } from '@/lib/inbox-groups'
import { cn } from '@/lib/utils'
import { projectSlots, useSlotSnapshot } from '@/lib/slots'
import { useIsDesktop, useIsFrameDesktop } from '@/lib/use-desktop'
import { MobileProjectHome } from '@/components/layout/mobile-home'
import type { Conversation } from '@/lib/types'
import { demoStorageKey } from '@/mock/config'

export default function HomePage() {
  const desktop = useIsDesktop()
  const sidebar = useIsFrameDesktop()
  const wide = useIsDesktop('(min-width: 1280px)')
  // Cadora Mobile M01: on a phone the 工作台 tab is the current project's home.
  if (!sidebar) return <MobileProjectHome />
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
  return <aside aria-label="今天" className="grid content-start">
    <Notice decisions={decisions.length} exceptions={exceptions} notices={notices} />
    {decisions.length > 0 && (
      <section aria-labelledby="today-decisions" className="mt-(--ui-space-32) grid">
        <h2 id="today-decisions" className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">等你拍板</h2>
        <ul className="mt-(--ui-space-14) grid gap-(--ui-space-14)">
          {decisions.slice(0, 4).map(item => {
            const owner = bots?.find(bot => item.taskId && bot.currentTaskId === item.taskId) ?? bots?.find(bot => bot.projectId === item.projectId && bot.role === 'pm')
            const summary = item.detail?.trim().split(/\r?\n/, 1)[0] || projects.data?.find(p => p.id === item.projectId)?.name
            return (
              <li key={item.id}>
                <Link to="/inbox" search={{ filter: 'decisions' }} className="relative flex min-h-(--ui-row-h-lg) items-start gap-3.5 rounded-(--ui-radius-bubble) bg-(--ui-surface-2) py-(--ui-space-14) ps-(--ui-space-14) pe-10 outline-offset-2 hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
                  <span className="mt-(--ui-space-6) flex shrink-0">{owner ? <MemberAvatar bot={owner} size={32} still /> : <BotAvatar role="pm" seed={7} shape="squircle" size={32} />}</span>
                  <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-(--ui-space-2)">
                    <span className="truncate text-(length:--ui-text-2) leading-5 font-bold text-(--ui-ink-1)" title={item.title}>{item.title}</span>
                    <span className="truncate text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">{summary}</span>
                  </span>
                  <ChevronRight aria-hidden className="absolute end-(--ui-space-14) top-(--ui-space-14) size-4 text-(--ui-ink-2)" />
                </Link>
              </li>
            )
          })}
        </ul>
      </section>
    )}
    {bots && bots.length > 0 && (
      <section aria-labelledby="today-team" className="mt-(--ui-space-32) grid justify-items-start gap-4">
        <h2 id="today-team" className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">团队动态</h2>
        <MembersPill team={bots} onClick={() => openMembers(busiest || bots[0]?.projectId || '')} />
      </section>
    )}
  </aside>
}

/** 「N 件事等你拍板」: the inbox summary card (desktop 103px, phone 74px). */
function Notice({ decisions, exceptions, notices, phone = false }: { decisions: number; exceptions: number; notices: number; phone?: boolean }) {
  return (
    <Link to="/inbox" className={cn('relative flex items-center rounded-(--ui-radius-card-lg) bg-(--ui-user-bubble) shadow-[inset_0_0_0_1px_var(--iris-notice-border)] outline-offset-2 hover:opacity-(--ui-press-opacity) focus-visible:outline-2 focus-visible:outline-(--ui-focus)',
      phone ? 'min-h-(--ui-chart-h) gap-4 ps-(--ui-space-14) pe-12' : 'min-h-(--ui-notice-h) gap-4 ps-(--ui-space-20) pe-14')}>
      <Inbox aria-hidden className="size-6 shrink-0 text-(--ui-primary-ink)" strokeWidth={1.75} />
      <span className={cn('grid min-w-0', phone ? 'gap-(--ui-space-4)' : 'gap-(--ui-space-4)')}>
        <span className={cn('font-bold text-(--ui-ink-1)', phone ? 'text-(length:--ui-text-chat) leading-snug' : 'text-(length:--ui-text-card) leading-6')}>{decisions ? `${decisions} 件事等你拍板` : '没有等你拍板的事'}</span>
        <span className={cn('text-(--ui-ink-2)', phone ? 'text-(length:--ui-text-3) leading-4' : 'text-(length:--ui-text-detail) leading-5')}>{exceptions || notices ? `另有 ${exceptions} 项异常、${notices} 条通知` : '收件箱已清空'}</span>
      </span>
      <ChevronRight aria-hidden className={cn('absolute top-1/2 size-(--ui-icon-md) -translate-y-1/2 text-(--ui-primary-ink)', phone ? 'end-(--ui-space-14)' : 'end-(--ui-space-20)')} />
    </Link>
  )
}

/** Phone: the same summary on top of the conversation list. */
function PhoneNotice() {
  const inbox = useInbox()
  const items = inbox.data
  if (!items) return null
  const decisions = items.filter(item => inboxGroup(item) === 'decisions').length
  const exceptions = items.filter(item => inboxGroup(item) === 'exceptions').length
  return <div className="pt-(--ui-space-8)"><Notice phone decisions={decisions} exceptions={exceptions} notices={items.length - decisions - exceptions} /></div>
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
  // Cadora Iris 搜索项目与消息 (F 17/F 18/F 29): the search opens as a sheet; ?q opens it with that keyword.
  const [searchOpen, setSearching] = useState(false)
  const searching = searchOpen || Boolean(query)
  const setQuery = (q: string) => {
    void navigate({ search: { q: q || undefined }, replace: true })
  }
  const [collapsed, setCollapsed] = useState(readCollapsed)

  function toggle(pid: string) {
    const next = collapsed.includes(pid) ? collapsed.filter(id => id !== pid) : [...collapsed, pid]
    setCollapsed(next)
    try { localStorage.setItem(collapsedKey, JSON.stringify(next)) } catch { /* Private browsing */ }
  }
  function closeSearch() {
    setSearching(false)
    setQuery('')
  }

  const list = conversations.data ?? []
  const groups = list.filter(c => c.kind === 'group' && c.projectId)
  const slots = useSlotSnapshot()
  const projects = groups.map(group => {
    const pid = group.projectId!
    return { pid, name: group.title.split(' · ')[0], group, pm: list.find(c => c.kind === 'pm' && c.projectId === pid) }
  })

  const actions = (
    <div className={cn('flex items-center', desktop ? 'gap-4' : 'gap-2')}>
      <button type="button" className="iris-icon-btn" aria-label="搜索" aria-haspopup="dialog" onClick={() => setSearching(true)}><Search aria-hidden /></button>
      <Link className="iris-icon-btn" aria-label="新建项目" to="/projects/new"><SquarePen aria-hidden className="size-(--ui-icon-lg)!" /></Link>
    </div>
  )

  return (
    <div className="workbench min-h-svh lg:min-h-full">
      <div className={desktop ? 'sticky top-0 z-20' : undefined}>
        <PageTopBar desktop={desktop || sidebar} title="工作台" action={actions} />
        <ProjectSearch open={searching} query={query} onQuery={setQuery} onClose={closeSearch} onPick={() => setSearching(false)} projects={projects} />
      </div>
      <div className={cn(wide ? 'mx-auto grid max-w-(--ui-layout-max) grid-cols-[minmax(0,552fr)_minmax(0,409fr)] items-start gap-(--ui-space-64) px-(--ui-space-56) pt-(--ui-space-32) pb-10' : desktop ? 'mx-auto max-w-(--ui-layout-reading) px-8 pt-6 pb-10' : 'px-4 pb-6')}>
      <div className="grid content-start gap-4">
        {!desktop && <PhoneNotice />}
        {desktop && <div className="flex items-center justify-between gap-3">
          <h2 className="text-(length:--ui-text-1) leading-7 font-bold text-(--ui-ink-1)">最近对话</h2>
          <Link to="/projects/new" className="inline-flex h-(--ui-control-h) items-center rounded-(--ui-radius-control) bg-(--ui-user-bubble) px-4 text-(length:--ui-text-2) font-medium text-(--ui-primary-ink) hover:opacity-(--ui-press-opacity)">接入新项目</Link>
        </div>}
        {conversations.isPending && <ListSkeleton rows={4} />}
        {conversations.isError && conversations.data === undefined && <ErrorState onRetry={() => conversations.refetch()} />}
        {conversations.data && !groups.length &&
          <EmptyState scope="section" reason="new" title="还没有项目"
            action={{ render: <Link to="/projects/new" />, nativeButton: false, children: '新建项目' }} />}
        {projects.map(({ pid, name, group, pm }, index) => {
          const quiet = !group.preview?.trim() && !pm?.preview?.trim()
          const open = !quiet && !collapsed.includes(pid)
          const team = bots?.filter(b => b.projectId === pid)
          const pmBot = team?.find(b => b.role === 'pm')
          const { running, queued } = projectSlots(slots.data, bots ?? [], pid)
          const status = quiet ? '暂无消息' : running ? `${running} 位正在工作` : queued ? `${queued} 项排队` : ''
          const Chevron = open ? ChevronDown : ChevronRight
          return (
            <section key={pid} aria-label={name} {...staggerItem(index)} className="rounded-(--ui-radius-card-lg) bg-(--ui-surface-2) px-2.5 pt-(--ui-space-12) pb-(--ui-space-4) has-[[aria-expanded=false]]:pb-(--ui-space-12) has-[[data-quiet]]:pb-(--ui-space-12)">
              {quiet
                ? <Link to="/p/$pid/group" params={{ pid }} search={{}} data-quiet className="flex h-(--ui-space-24) items-center gap-2 ps-2 pe-2">
                    <ProjectTitle name={name} status={status} chevron={<Chevron aria-hidden className="size-(--ui-icon-sm) shrink-0" />} desktop={desktop} />
                  </Link>
                : <button type="button" className="flex h-(--ui-space-24) w-full items-center gap-2 ps-2 pe-2 text-start" aria-expanded={open} aria-controls={`workbench-project-${pid}`} onClick={() => toggle(pid)}>
                    <ProjectTitle name={name} status={status} chevron={<Chevron aria-hidden className="size-(--ui-icon-sm) shrink-0" />} desktop={desktop} />
                  </button>}
              <MotionFold open={open} id={`workbench-project-${pid}`}>
                <ul className={desktop ? 'mt-(--ui-space-6)' : 'mt-(--ui-space-6)'}>
                  <ConversationRow kind="pm" pid={pid} title={pmBot?.name || 'PM'} conversation={pm} desktop={desktop}
                    avatar={pmBot ? <MemberAvatar bot={pmBot} size={40} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={40} />} />
                  <ConversationRow kind="group" pid={pid} title="项目组" conversation={group} desktop={desktop}
                    avatar={team?.length ? <TeamAvatar team={team} size={39} /> : <UsersRound aria-hidden="true" className="size-10 rounded-full bg-muted p-2.5 text-muted-foreground" />} />
                </ul>
              </MotionFold>
            </section>
          )
        })}
      </div>
      {wide && <TodayDesk />}
      </div>
    </div>
  )
}

type WorkbenchProject = { pid: string; name: string; group: Conversation; pm?: Conversation }

function ProjectSearch({ open, query, onQuery, onClose, onPick, projects }: {
  open: boolean
  query: string
  onQuery: (q: string) => void
  onClose: () => void
  /** Following a result leaves the page; only close the sheet so the router owns the next URL. */
  onPick: () => void
  projects: WorkbenchProject[]
}) {
  const bots = useAllBots().data?.filter(b => !b.deleted)
  const slots = useSlotSnapshot()
  const [runningOnly, setRunningOnly] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const term = query.trim().toLowerCase()
  const matches = projects.filter(p => {
    if (runningOnly && !projectSlots(slots.data, bots ?? [], p.pid).running) return false
    return !term || [p.name, p.group.preview, p.pm?.preview ?? ''].join(' ').toLowerCase().includes(term)
  })
  const filtering = !!term || runningOnly
  return (
    <FormOverlay open={open} onOpenChange={next => { if (!next) onClose() }} title="搜索项目与消息" size="md">
      <Field id="workbench-search" label="关键词">
        <Control kind="input" ref={input} autoFocus type="search" aria-label="搜索项目或消息" placeholder="项目名或消息内容"
          value={query} onChange={event => onQuery(event.target.value)} />
      </Field>
      <SwitchField id="workbench-running-only" label="只看运行中的项目" checked={runningOnly} onCheckedChange={setRunningOnly} />
      {filtering && !matches.length
        ? <div className="grid justify-items-center gap-(--ui-space-24) py-(--ui-space-32)" role="status">
            <p className="text-(length:--ui-text-chat) font-bold text-(--ui-ink-1)">没有匹配的项目或消息</p>
            <button type="button" className="iris-soft-add w-full justify-center" onClick={() => { onQuery(''); setRunningOnly(false); input.current?.focus() }}>清除搜索</button>
          </div>
        : filtering && <div className="grid gap-(--ui-space-16)" data-testid="workbench-search-results">
            {matches.map(({ pid, name, group, pm }) => {
              const team = bots?.filter(b => b.projectId === pid)
              const pmBot = team?.find(b => b.role === 'pm')
              return (
                <section key={pid} aria-label={name}>
                  <h3 className="py-(--ui-space-8) text-(length:--ui-text-chat) font-bold text-(--ui-ink-1)">{name}</h3>
                  <ul>
                    <SearchResultRow to="pm" pid={pid} title={pmBot?.name || 'PM'} preview={pm?.preview} onPick={onPick}
                      avatar={pmBot ? <MemberAvatar bot={pmBot} size={36} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={36} />} />
                    <SearchResultRow to="group" pid={pid} title="项目组" preview={group.preview} onPick={onPick}
                      avatar={team?.length ? <TeamAvatar team={team} size={36} /> : <UsersRound aria-hidden="true" className="size-9 rounded-full bg-muted p-2 text-muted-foreground" />} />
                  </ul>
                </section>
              )
            })}
          </div>}
    </FormOverlay>
  )
}

function SearchResultRow({ to, pid, title, preview, avatar, onPick }: { to: 'pm' | 'group'; pid: string; title: string; preview?: string; avatar: ReactNode; onPick: () => void }) {
  const className = 'flex min-h-(--ui-row-h-lg) items-center gap-(--ui-space-12) border-b border-(--iris-row-seam) outline-offset-[-2px] hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus)'
  const body = <>
    <span className="flex shrink-0">{avatar}</span>
    <span className="grid min-w-0 flex-1 gap-(--ui-space-4)">
      <span className="truncate text-(length:--ui-text-2) font-medium text-(--ui-ink-1)">{title}</span>
      <span className="truncate text-(length:--ui-text-detail) text-(--iris-muted)">{preview?.trim() || '还没有消息'}</span>
    </span>
    <ChevronRight aria-hidden className="size-(--ui-icon-sm) shrink-0 text-(--ui-ink-2)" />
  </>
  return (
    <li>
      {to === 'pm'
        ? <Link to="/p/$pid/pm" params={{ pid }} onClick={onPick} className={className}>{body}</Link>
        : <Link to="/p/$pid/group" params={{ pid }} search={{}} onClick={onPick} className={className}>{body}</Link>}
    </li>
  )
}

function ProjectTitle({ name, status, chevron, desktop }: { name: string; status: string; chevron: ReactNode; desktop: boolean }) {
  return <>
    <span className="min-w-0 flex-1 truncate text-(length:--ui-text-chat) leading-snug font-bold text-(--ui-ink-2)" title={name}>{name}</span>
    {status && <span className={cn('shrink-0 text-(--iris-muted) tabular-nums', desktop ? 'text-(length:--ui-text-3) leading-4' : 'text-(length:--ui-text-compact-meta) leading-4')}>{status}</span>}
    <span className="flex text-(--ui-ink-2)">{chevron}</span>
  </>
}

function ConversationRow({ kind, pid, title, conversation, avatar, desktop }: {
  kind: 'pm' | 'group'
  pid: string
  title: string
  conversation?: Conversation
  avatar: ReactNode
  desktop: boolean
}) {
  const at = conversation?.at ?? 0
  const preview = conversation?.preview.trim()
  const unread = kind === 'pm' && (conversation?.unread ?? 0) > 0
  const className = cn('relative flex items-center rounded-(--ui-radius-bubble) outline-offset-[-2px] hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus)',
    desktop ? 'min-h-(--ui-row-h-lg) gap-3.5 ps-2.5 pe-(--ui-space-8)' : 'min-h-(--ui-row-h) gap-3 ps-0.5 pe-0.5')
  const body = <>
    <span className="flex shrink-0">{avatar}</span>
    <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-(--ui-space-4)">
      <span className="flex items-baseline gap-2">
        <span className={cn('min-w-0 flex-1 truncate font-bold text-(--ui-ink-1)', desktop ? 'text-(length:--ui-text-chat) leading-5' : 'text-(length:--ui-text-2) leading-5')} title={title}>{title}</span>
        {at > 0 && <time className="shrink-0 text-(length:--ui-text-compact-meta) leading-4 text-(--iris-muted) tabular-nums" dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString('zh-CN')}>{formatUpdated(at)}</time>}
      </span>
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">{preview || '还没有消息'}</span>
        {unread && <span aria-label="有未读消息" className="size-(--ui-dot) shrink-0 rounded-full bg-(--ui-primary)" />}
      </span>
    </span>
  </>
  return (
    <li>
      {kind === 'pm'
        ? <Link to="/p/$pid/pm" params={{ pid }} data-testid="workbench-row" className={className}>{body}</Link>
        : <Link to="/p/$pid/group" params={{ pid }} search={{}} data-testid="workbench-row" className={className}>{body}</Link>}
    </li>
  )
}
