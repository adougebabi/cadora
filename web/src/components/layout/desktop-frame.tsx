import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { workingCount } from '@/lib/member-activity'
import { useProjectNav, useProjectNavStore, type ProjectEntry, type ProjectNav } from '@/lib/project-nav'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  BookOpen, Bot as BotIcon, Boxes, ChevronDown, ChevronRight, CircleDashed, Clock3, Columns3, FolderKanban, History,
  Inbox, MessageCircle, Plus, Server, Settings, Sparkles, Waypoints,
} from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { BotAvatar, MemberAvatar } from '@/components/bot/avatar'
import { useAllBots, useConversations, useKnowledge, useMe, useTasks, useTeam } from '@/lib/queries'
import { useOverviewSegment } from '@/lib/overview'
import { boardCardCount } from '@/lib/board-counts'
import { displayState, projectTaskGroups } from '@/lib/queue'
import { useUi } from '@/store/ui'
import type { Task } from '@/lib/types'
import './desktop-frame.css'

/** The project column can be folded away; the view header owns the toggle (Cadora Channels G06). */
type Frame = { collapsed: boolean; toggle: () => void; hasProjectColumn: boolean }
const FrameContext = createContext<Frame | null>(null)
export const FrameProvider = FrameContext.Provider
export function useFrame() { return useContext(FrameContext) }

const tiles = ['var(--ui-project-tile-1)', 'var(--ui-project-tile-2)', 'var(--ui-project-tile-3)', 'var(--ui-project-tile-4)']
const glyphs = [Boxes, FolderKanban, Waypoints, Sparkles]

/** A project's tile colour and glyph stay put: they follow its place in the project list. */
export function ProjectMark({ index, size = 'lg' }: { index: number; size?: 'sm' | 'lg' }) {
  const Glyph = glyphs[index % glyphs.length]
  return (
    <span className="frame-project-mark" data-size={size} style={{ background: tiles[index % tiles.length] }} aria-hidden>
      <Glyph />
    </span>
  )
}

export function useProjectList() {
  return useProjectListQuery().projects
}

/** The project list with its load state, so "still loading" and "could not load" never read as "no projects". */
export function useProjectListQuery() {
  const conversations = useConversations()
  const groups = conversations.data?.filter(c => c.kind === 'group' && c.projectId) ?? []
  const projects = groups.map(c => ({
    id: c.projectId!,
    name: c.title.split(' · ')[0],
    unread: !!conversations.data?.some(item => item.projectId === c.projectId && item.unread > 0),
  }))
  const status: 'pending' | 'error' | 'ready' = conversations.data ? 'ready' : conversations.isError ? 'error' : 'pending'
  return { projects, status, retry: () => void conversations.refetch() }
}

/** 项目身份栏: the current project's name stays visible at the top; its menu holds project-level entries. */
export function ProjectIdentityBar({ pid }: { pid?: string }) {
  const projects = useProjectList()
  const navigate = useNavigate()
  const openMembers = useUi(s => s.openMembers)
  const index = projects.findIndex(p => p.id === pid)
  const project = projects[index]
  return (
    <div className="frame-title-bar" data-frame-title="">
      {project ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" className="frame-identity" aria-label={`${project.name} · 项目菜单`} />}>
            <ProjectMark index={index} size="sm" />
            <strong>{project.name}</strong>
            <ChevronDown aria-hidden className="frame-identity-caret" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-auto min-w-48">
            <DropdownMenuItem className="min-h-11" onClick={() => openMembers(project.id)}>成员与动态</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onClick={() => navigate({ to: '/p/$pid/settings', params: { pid: project.id } })}>项目设置</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onClick={() => navigate({ to: '/projects/new' })}>新建项目</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : <span className="frame-identity" aria-hidden><Boxes className="frame-identity-logo" />Cadora</span>}
    </div>
  )
}

/** 全局导航: product, inbox, one tile per project, new project; spaces, settings and me at the bottom. */
export function GlobalRail({ current, onSearch }: { current?: string; onSearch: () => void }) {
  const projects = useProjectList()
  const conversations = useConversations()
  const user = useMe().data?.user ?? ''
  const pending = useOverviewSegment('inbox')?.data?.length ?? conversations.data?.find(c => c.kind === 'inbox')?.pending ?? 0
  const path = useRouterState({ select: s => s.location.pathname })
  const hint = (name: string, code?: string) => ({ 'aria-label': code ? `${name} ⌥${code}` : name, title: name, 'data-key': code })
  return (
    <nav className="frame-rail" aria-label="全局导航" data-frame-nav="">
      <Link to="/" className="frame-dock frame-dock-product" {...hint('Cadora 工作台')} data-selected={path === '/' || undefined}><Boxes aria-hidden /></Link>
      <Link to="/inbox" className="frame-dock" {...hint(pending ? `收件箱 · ${pending} 项待处理` : '收件箱', '1')} data-selected={path.endsWith('/inbox') || undefined}>
        <Inbox aria-hidden />
        {pending > 0 && <span className="frame-badge tabular-nums" aria-hidden>{pending > 99 ? '99+' : pending}</span>}
      </Link>
      <button type="button" className="frame-dock" onClick={onSearch} aria-label="搜索 ⌘K" title="搜索项目、消息或成员"><SearchGlyph /></button>
      <hr className="frame-rule" />
      <div className="frame-projects" role="list" aria-label="项目">
        {projects.map((project, index) => (
          <Link key={project.id} role="listitem" to="/p/$pid/group" params={{ pid: project.id }} search={{}}
            className="frame-dock frame-dock-project" data-selected={project.id === current || undefined}
            aria-label={project.unread ? `${project.name}，有未读消息` : project.name} aria-current={project.id === current ? 'true' : undefined} title={project.name}>
            <ProjectMark index={index} />
            {project.unread && <span className="frame-dot" aria-hidden />}
          </Link>
        ))}
        <Link to="/projects/new" className="frame-dock frame-dock-add" aria-label="新建项目" title="新建项目"><Plus aria-hidden /></Link>
      </div>
      <div className="frame-rail-bottom">
        <Link to="/spaces" className="frame-dock" {...hint('空间', '7')} data-selected={path === '/spaces' || undefined}><Server aria-hidden /></Link>
        <Link to="/settings" className="frame-dock" {...hint('设置', '8')} data-selected={path === '/settings' || path === '/settings/feedback/github' || undefined}><Settings aria-hidden /></Link>
        <Link to="/settings" className="frame-dock frame-me" {...hint('个人设置', '9')}>
          <span>{user.slice(0, 2).toUpperCase() || 'ME'}</span>
        </Link>
      </div>
    </nav>
  )
}

function SearchGlyph() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
}

/** 项目导航: members, the five common entries, then the tasks in progress / in the queue as chat filters. */
/** variant 'home': the phone's 工作台 (Cadora Mobile M01) — the same entries and groups under the project header. */
export function ProjectColumn({ pid, variant = 'column' }: { pid: string; variant?: 'column' | 'home' }) {
  const { t } = useTranslation()
  const location = useRouterState({ select: s => s.location })
  const teamQuery = useTeam(pid)
  const team = teamQuery.data ?? []
  const allBots = useAllBots().data ?? []
  const tasks = useTasks(pid)
  const knowledge = useKnowledge(pid)
  const conversations = useConversations()
  const openMembers = useUi(s => s.openMembers)
  const memory = useProjectNav(pid)
  const patchNav = useProjectNavStore(state => state.patch)
  const open = memory.open
  const setOpen = (update: (v: ProjectNav['open']) => ProjectNav['open']) => patchNav(pid, { open: update(open) })
  const scroller = useRef<HTMLDivElement>(null)
  // Back on this project: return to where its list was scrolled.
  const scrolled = useRef(0)
  useLayoutEffect(() => {
    const element = scroller.current
    scrolled.current = useProjectNavStore.getState().byProject[pid]?.scroll ?? 0
    if (element) element.scrollTop = scrolled.current
    // Saved once on leaving, not on every scroll event.
    return () => useProjectNavStore.getState().patch(pid, { scroll: scrolled.current })
  }, [pid])
  const pm = team.find(b => b.role === 'pm')
  // Counted only once both the team and its tasks are in; until then nothing is claimed.
  const working = teamQuery.data && tasks.data ? workingCount(team, tasks.data) : undefined
  const search = new URLSearchParams(location.searchStr)
  // On the phone's 工作台 the URL is "/": the highlight comes from where he last was in this project.
  const home = variant === 'home'
  const board = home ? memory.entry === 'board' || memory.entry === 'task' : search.get('tab') === 'board'
  const thread = home ? (memory.entry === 'group' && memory.thread) || '' : search.get('thread') ?? ''
  const remembered: Record<string, ProjectEntry> = { '/pm': 'pm', '/group': 'group', '/knowledge': 'knowledge', '/automations': 'automations' }
  const at = (suffix: string) => home
    ? suffix === '/group' ? memory.entry === 'group' || memory.entry === 'board' || memory.entry === 'task' : memory.entry === remembered[suffix]
    : location.pathname === `/p/${pid}${suffix}`
  const pmUnread = !!conversations.data?.some(c => c.projectId === pid && c.kind === 'pm' && c.unread > 0)
  const groupUnread = !!conversations.data?.some(c => c.projectId === pid && c.kind === 'group' && c.unread > 0)
  const total = useMemo(() => tasks.data ? boardCardCount(tasks.data) : undefined, [tasks.data])
  const { running, queued } = useMemo(() => projectTaskGroups(tasks.data ?? []), [tasks.data])
  const bot = (task: Task) => allBots.find(b => b.id === (task.runBotId ?? task.botId))
  const entry = (props: { to: string; icon: ReactNode; label: string; count?: number; selected: boolean; unread?: boolean; search?: Record<string, unknown> }) => (
    <Link to={props.to} params={{ pid }} search={props.search ?? {}} className="frame-entry" data-selected={props.selected || undefined}
      aria-current={props.selected ? 'page' : undefined}>
      {props.icon}
      <span className="frame-entry-label">{props.label}</span>
      {props.unread && <span className="frame-unread" aria-label="有未读消息" />}
      {props.count !== undefined && <span className="frame-entry-count tabular-nums">{props.count}</span>}
    </Link>
  )
  const group = (key: 'running' | 'queued', label: string, list: Task[]) => (
    <section className="frame-task-group" aria-label={label}>
      <button type="button" className="frame-group-head" aria-expanded={open[key]} onClick={() => setOpen(v => ({ ...v, [key]: !v[key] }))}>
        {open[key] ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
        <span>{label}</span>{tasks.data && <span className="tabular-nums">{list.length}</span>}
      </button>
      {open[key] && !tasks.data && (tasks.isError
        ? <button type="button" className="frame-task frame-task-error" onClick={() => void tasks.refetch()}>任务读取失败，点此重试</button>
        : <span className="frame-task frame-task-loading" aria-busy="true">读取中…</span>)}
      {open[key] && list.map(task => {
        const who = bot(task)
        const parent = task.parentId ? t('subtask.belongsTo', { id: task.parentId }) : undefined
        const phase = parent ? t(`taskState.${displayState(task)}`, { defaultValue: '未知' }) : undefined
        const attention = task.state === 'awaiting_approval' || task.state === 'awaiting_merge' || task.state === 'parked' || task.state === 'paused'
        return (
          <Link key={task.id} to="/p/$pid/group" params={{ pid }} search={{ thread: task.id }} className="frame-task"
            data-subtask={parent ? '' : undefined}
            data-selected={(at('/group') && thread === task.id) || undefined} title={[task.id, task.title, parent, phase].filter(Boolean).join(' · ')}>
            {key === 'running' && who ? <MemberAvatar bot={who} size={23} /> : key === 'running' ? <Clock3 aria-hidden /> : <CircleDashed aria-hidden className="frame-task-queued" />}
            {parent ? <span className="grid min-w-0 flex-1">
              <span className="frame-task-title">{task.title}</span>
              <span className="truncate text-(length:--ui-text-3)">{parent} · {phase}</span>
            </span> : <span className="frame-task-title">{task.title}</span>}
            {attention && <span className="frame-attention" aria-label="需要处理" />}
          </Link>
        )
      })}
    </section>
  )
  return (
    <aside className="frame-project" data-variant={variant} aria-label="项目导航">
      {variant === 'home' ? <div className="frame-project-head">
        <button type="button" className="frame-team" data-members-pill="" onClick={() => openMembers(pid)} aria-label={`成员与动态 · ${teamQuery.data ? `${team.length} 位成员` : '成员读取中'}`}>
          {team.length > 0 && <span className="frame-team-faces" aria-hidden>{team.slice(0, 3).map(b => <MemberAvatar key={b.id} bot={b} size={24} />)}</span>}
          <span>{teamQuery.data ? `${team.length} 位成员` : teamQuery.isError ? '成员读取失败' : '成员读取中…'}</span>
          <ChevronRight aria-hidden />
        </button>
        {working !== undefined
          ? <span className="frame-working" data-idle={working ? undefined : ''}>{working} 人在工作</span>
          : <span className="frame-working" data-idle="" aria-busy={!teamQuery.isError && !tasks.isError}>{teamQuery.isError || tasks.isError ? '状态读取失败' : '读取中…'}</span>}
      </div> : <div className="frame-project-head">
        <button type="button" className="frame-team" data-members-pill="" onClick={() => openMembers(pid)} aria-label={`成员与动态 · ${teamQuery.data ? `${team.length} 位成员` : '成员读取中'}`}>
          {team.length > 0 && <span className="frame-team-faces" aria-hidden>{team.slice(0, 3).map(b => <MemberAvatar key={b.id} bot={b} size={24} />)}</span>}
          <span>{teamQuery.data ? `${team.length} 位成员` : teamQuery.isError ? '成员读取失败' : '成员读取中…'}</span>
          <ChevronRight aria-hidden />
        </button>
        <Link to="/p/$pid/settings" params={{ pid }} className="frame-icon-btn" aria-label="项目设置" title="项目设置"><Settings aria-hidden /></Link>
      </div>}
      <div className="frame-project-scroll" ref={scroller} onScroll={event => { scrolled.current = event.currentTarget.scrollTop }}>
        <nav className="frame-entries" aria-label="项目入口">
          {entry({ to: '/p/$pid/pm', label: pm?.name || 'PM', selected: at('/pm'), unread: pmUnread,
            icon: pm ? <MemberAvatar bot={pm} size={25} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={25} /> })}
          {entry({ to: '/p/$pid/group', label: '项目群聊', selected: at('/group') && !board && !thread, unread: groupUnread, icon: <MessageCircle aria-hidden /> })}
          {entry({ to: '/p/$pid/group', search: { tab: 'board' }, label: '任务看板', count: total, selected: (at('/group') && board) || (!home && location.pathname.startsWith(`/p/${pid}/task/`)), icon: <Columns3 aria-hidden /> })}
          {entry({ to: '/p/$pid/knowledge', label: '项目规范', count: knowledge.data?.docs.length, selected: at('/knowledge'), icon: <BookOpen aria-hidden /> })}
          {entry({ to: '/p/$pid/automations', label: '自动化', selected: at('/automations'), icon: <BotIcon aria-hidden /> })}
        </nav>
        {group('running', '进行中', running)}
        {group('queued', '排队中', queued)}
      </div>
      <Link to="/p/$pid/history" params={{ pid }} className="frame-history" data-selected={(home ? memory.entry === 'history' : at('/history')) || undefined}>
        <History aria-hidden /><span>历史任务</span><ChevronRight aria-hidden />
      </Link>
    </aside>
  )
}
