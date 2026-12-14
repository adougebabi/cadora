import { runningTaskCount } from '@/lib/queue'
import { useState, type ReactNode } from 'react'
import { Link, Navigate } from '@tanstack/react-router'
import { Boxes, Server, UsersRound, ChevronDown, ChevronRight, Plus, Search } from 'lucide-react'
import { NavigationMenu } from '@/components/layout/menu'
import { ListSkeleton, EmptyState, ErrorState } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BotAvatar, MemberAvatar } from '@/components/bot/avatar'
import { useTasks, useAllBots, useConversations, useProjects } from '@/lib/queries'
import { useIsDesktop } from '@/lib/use-desktop'
import type { Conversation } from '@/lib/types'
import { lastGroupView } from '@/store/ui'

export default function HomePage() {
  // Same breakpoint as the shell: phones and tablets get the workbench, desktop has the sidebar.
  const desktop = useIsDesktop('(min-width: 769px)')
  return desktop ? <DesktopHome /> : <Workbench />
}

function DesktopHome() {
  const projects = useProjects()
  if (projects.isPending) return <ListSkeleton rows={4} />
  if (projects.isError && projects.data === undefined) return <ErrorState onRetry={() => projects.refetch()} />
  const project = projects.data?.[0]
  if (!project) return <><NavigationMenu /><EmptyState title="还没有项目" detail="在侧栏点击加号新建项目" /></>
  return <Navigate to="/p/$pid/group" params={{ pid: project.id }} search={{ tab: 'board' }} replace />
}

const collapsedKey = 'cadora.home.collapsed'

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

function Workbench() {
  const conversations = useConversations()
  const bots = useAllBots().data?.filter(b => !b.deleted) ?? []
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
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
  const term = query.trim().toLowerCase()
  const projects = groups.map(group => {
    const pid = group.projectId!
    return { pid, name: group.title.split(' · ')[0], group, pm: list.find(c => c.kind === 'pm' && c.projectId === pid) }
  }).filter(p => !term || [p.name, p.group.preview, p.pm?.preview ?? ''].join(' ').toLowerCase().includes(term))

  return (
    <div className="workbench min-h-svh">
      <header className="pt-safe sticky top-0 z-20 bg-[#FAFAFA]/90 backdrop-blur-md dark:bg-background/90">
        {searching ? (
          <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-3">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input autoFocus type="search" aria-label="搜索项目或消息" placeholder="搜索项目或消息"
                value={query} onChange={event => setQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Escape') closeSearch() }}
                className="h-11 rounded-full bg-white ps-9 text-base dark:bg-card" />
            </div>
            <Button type="button" variant="ghost" className="h-11 rounded-full px-3" onClick={closeSearch}>取消</Button>
          </div>
        ) : (
          <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 ps-4 pe-3">
            <div className="flex items-center gap-2 text-[19px] font-semibold tracking-tight">
              <Boxes aria-hidden className="size-6 text-primary" strokeWidth={1.75} />Cadora
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="icon" aria-label="搜索" onClick={() => setSearching(true)} className={roundButton}>
                <Search />
              </Button>
              <Button variant="ghost" size="icon" aria-label="新建项目" className={roundButton} render={<Link to="/projects/new" />}>
                <Plus />
              </Button>
            </div>
          </div>
        )}
      </header>
      <div className="mx-auto max-w-2xl space-y-5 px-4 pt-2 pb-4">
        {!searching && (
          <Link to="/spaces" className="flex min-h-12 items-center gap-3 rounded-2xl bg-card px-4 text-[15px] font-medium shadow-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <Server aria-hidden className="size-5 text-muted-foreground" />
            空间
            <ChevronRight aria-hidden className="ms-auto size-4 text-muted-foreground" />
          </Link>
        )}
        {conversations.isPending && <ListSkeleton rows={4} />}
        {conversations.isError && conversations.data === undefined && <ErrorState onRetry={() => conversations.refetch()} />}
        {conversations.data && !groups.length &&
          <EmptyState title="还没有项目" action={<Button render={<Link to="/projects/new" />}>新建项目</Button>} />}
        {!!groups.length && !projects.length && <EmptyState title="没有匹配的项目或消息" detail="换个关键词试试" />}
        {projects.map(({ pid, name, group, pm }) => {
          const open = !!term || !collapsed.includes(pid)
          const Chevron = open ? ChevronDown : ChevronRight
          const team = bots.filter(b => b.projectId === pid)
          const pmBot = team.find(b => b.role === 'pm')
          return (
            <section key={pid} aria-label={name}>
              <button type="button" aria-expanded={open} onClick={() => toggle(pid)}
                className="-ms-1 flex min-h-11 w-full items-center gap-1.5 rounded-lg px-1 text-start text-base font-semibold">
                <Chevron aria-hidden className="size-3.5" />
                <span className="truncate">{name}</span>
                <RunningCount pid={pid} />
              </button>
              {open && (
                <ul className="space-y-1">
                  <Row kind="pm" pid={pid} title="PM" conversation={pm}
                    avatar={pmBot ? <MemberAvatar bot={pmBot} size={40} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={40} />} />
                  <Row kind="group" pid={pid} title={`${name} · 项目组`} conversation={group}
                    avatar={<UsersRound aria-hidden="true" className="size-11 rounded-full bg-muted p-2.5 text-muted-foreground" />} />
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

const roundButton = 'size-11 rounded-full border border-gray-200/60 bg-white shadow-xs dark:border-border dark:bg-card [&_svg]:size-5'

function Row({ kind, pid, title, conversation, avatar }: {
  kind: 'pm' | 'group'
  pid: string
  title: string
  conversation?: Conversation
  avatar: ReactNode
}) {
  const at = conversation?.at ?? 0
  const preview = conversation?.preview.trim()
  const body = <>
        <span className="flex shrink-0">{avatar}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{title}</span>
            {at > 0 && (
              <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString('zh-CN')}
                className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatUpdated(at)}</time>
            )}
          </span>
          <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{preview || '还没有消息'}</span>
        </span>
  </>
  const className = 'flex min-h-[76px] items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-black/[0.03] dark:hover:bg-white/5'
  return (
    <li>
      {kind === 'pm'
        ? <Link to="/p/$pid/pm" params={{ pid }} data-testid="workbench-row" className={className}>{body}</Link>
        // ui-design-language 二.2: the project entry opens the group chat by default, or the view picked last time.
        : lastGroupView(pid) === 'knowledge'
          ? <Link to="/p/$pid/knowledge" params={{ pid }} data-testid="workbench-row" className={className}>{body}</Link>
          : <Link to="/p/$pid/group" params={{ pid }} search={lastGroupView(pid) === 'board' ? { tab: 'board' } : {}} data-testid="workbench-row" className={className}>{body}</Link>}
    </li>
  )
}

function RunningCount({ pid }: { pid: string }) {
  const tasks = useTasks(pid)
  const count = tasks.data && runningTaskCount(tasks.data)
  if (count === undefined) {
    return <span className="ms-auto shrink-0 text-[13px] font-normal text-muted-foreground">
      {tasks.isError ? '运行数获取失败' : '统计中…'}
    </span>
  }
  return <span className="ms-auto inline-flex shrink-0 items-center gap-1.5 text-[13px] font-normal text-muted-foreground tabular-nums">
    <span className={count ? 'size-2 rounded-full bg-info' : 'size-2 rounded-full bg-muted-foreground/50'} />
    {count} 运行中
  </span>
}
