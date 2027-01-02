import type { Task } from '@/lib/types'
import { workingCount } from '@/lib/member-activity'
import { ChipButton as Chip } from '@/components/ui/chip'
import { useIsDesktop, useIsFrameDesktop } from '@/lib/use-desktop'
import { DesktopProjectBar, MobileProjectBar, type ProjectView } from '@/components/layout/group-bar'
import { SubHeaderBar } from '@/components/layout/sub-header-bar'
import { ScrollHeader } from '@/components/layout/scroll-header'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams, useRouter, useSearch } from '@tanstack/react-router'
import { Ellipsis, ListFilter, Plus, Search, X } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Action, Control, EmptyState } from '@/components/patterns'
import { ListSkeleton, QueryView } from '@/components/common'
import { TabsRoot, TabsContent } from '@/components/ui/tabs'
import { TeamAvatar } from '@/components/bot/avatar'
import { groupTaskLabel } from '@/lib/status'
import { isRunningTask } from '@/lib/queue'
import { boardCardCount } from '@/lib/board-counts'
import { cn } from '@/lib/utils'
import { TaskBoard, TaskBoardError, TaskBoardSkeleton } from '@/components/task'
import { ButtonPreview } from '@/components/patterns/button-preview'
import { NewTaskButton } from '@/components/task/new-task'
import { MessageList } from '@/components/chat'
import { ChatPane } from '@/components/chat/pane'
import { useBots, useTeam, useKnowledge, useLoadMessage, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { focusedMessageId } from '@/lib/message-focus'
import { toast } from 'sonner'
import { groupDispatches, messageTasks } from '@/components/chat/group-message'
import KnowledgePanel from './knowledge'
import { AutomationList } from '@/components/automations/list'
import { MembersPill } from '@/components/bot/members-pill'
import { AutomationForm } from '@/components/automation/automation-form'
import { rememberGroupView, useUi } from '@/store/ui'
import { displayState } from '@/lib/queue'
import type { BoardFilters, GroupChatFilters } from '@/router'

export default function GroupPage() {
  const { pid } = useParams({ from: '/p/$pid/group' })
  const search = useSearch({ from: '/p/$pid/group' })
  return <GroupView pid={pid} tab={search.tab ?? 'chat'} boardFilters={search} chatFilters={search} />
}

export function KnowledgePage() {
  const { pid } = useParams({ from: '/p/$pid/knowledge' })
  return <GroupView pid={pid} tab="knowledge" />
}

export function AutomationsPage() {
  const { pid } = useParams({ from: '/p/$pid/automations' })
  return <GroupView pid={pid} tab="automations" />
}

function GroupView({ pid, tab, boardFilters, chatFilters }: {
  pid: string
  tab: ProjectView
  boardFilters?: BoardFilters
  chatFilters?: GroupChatFilters
}) {
  const { t } = useTranslation()
  const project = useProject(pid)
  const knowledge = useKnowledge(pid)
  const bots = useTeam(pid)
  const desktop = useIsFrameDesktop()
  const headerDesktop = useIsDesktop('(min-width: 768px)')
  const wide = useIsDesktop()
  const scrollInMain = tab === 'board' || tab === 'automations' || (desktop && !wide && tab === 'knowledge')
  const Header = tab === 'board' || tab === 'automations' ? ScrollHeader : Fragment
  // useBots shares the team cache and polls only while live updates are disconnected.
  const onRecord = useBots(pid, desktop ? 30_000 : undefined)
  const tasks = useTasks(pid)
  const timeline = useMessages(`group:${pid}`, tab === 'chat')
  const router = useRouter()
  const setTab = (value: unknown) => {
    if (value === tab) return
    const focusedTab = document.activeElement?.closest('[data-project-subnav] [role="tab"]')
    const changesRoute = tab === 'knowledge' || value === 'knowledge' || tab === 'automations' || value === 'automations'
    if (focusedTab && changesRoute) {
      const unsubscribe = router.subscribe('onRendered', ({ pathChanged }) => {
        if (!pathChanged) return
        unsubscribe()
        if (!focusedTab.isConnected && document.activeElement === document.body) {
          document.querySelector<HTMLElement>('[data-project-subnav] [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
        }
      })
    }
    setToolbar(undefined)
    setMobileFilterOpen(false)
    setFiltering(false)
    if (value === 'knowledge') return navigate({ to: '/p/$pid/knowledge', params: { pid }, search: {} })
    if (value === 'automations') return navigate({ to: '/p/$pid/automations', params: { pid } })
    return navigate({
      to: '/p/$pid/group', params: { pid },
      search: { tab: value === 'board' ? 'board' : undefined },
    })
  }
  const setBoardFilters = (patch: BoardFilters) => navigate({
    from: '/p/$pid/group', to: '/p/$pid/group', params: { pid },
    search: previous => ({ ...previous, ...patch, tab: 'board' }), replace: true, resetScroll: false,
  })
  const openMembers = useUi((s) => s.openMembers)
  const navigate = useNavigate()
  const markRead = useMarkRead()
  const lastId = tab === 'chat' ? [...(timeline.data ?? [])].reverse().find((m) => !(m.kind === 'text' && m.localStatus))?.id : undefined
  useEffect(() => {
    if (lastId) markRead.mutate(`group:${pid}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId])
  const name = project.data?.name ?? (desktop ? (project.isPending ? '加载中…' : '未知项目') : '')
  const goTask = (tid: string) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })
  const { thread = '', message: query = '' } = chatFilters ?? {}
  const setChatFilters = (patch: GroupChatFilters) => navigate({
    from: '/p/$pid/group', to: '/p/$pid/group', params: { pid },
    search: previous => ({ ...previous, ...patch }), replace: true, resetScroll: false,
  })
  const setQuery = (message: string) => setChatFilters({ message: message || undefined })
  const [filtering, setFiltering] = useState(false)
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false)
  // 查看详情 from the inbox opens #message-<id> (with no chat filters in the URL, so none can hide it).
  const hash = useLocation({ select: location => location.hash })
  const focusMessageId = tab === 'chat' ? focusedMessageId(hash) : undefined
  const clearFocusMessage = () => {
    void navigate({
      from: '/p/$pid/group', to: '/p/$pid/group', params: { pid },
      search: previous => previous, hash: '', replace: true, resetScroll: false,
    })
  }
  useLoadMessage(`group:${pid}`, focusMessageId, timeline.data, () => {
    toast.error('这条消息已不在群聊记录里')
    clearFocusMessage()
  })
  if (desktop && mobileFilterOpen) setMobileFilterOpen(false)
  const toggleFilter = (open: boolean) => {
    setFiltering(open)
    if (!open && (thread || query)) void setChatFilters({ thread: undefined, message: undefined })
  }
  useEffect(() => {
    if (tab !== 'automations') rememberGroupView(pid, tab)
  }, [pid, tab])
  const team = bots.data ?? []
  const [toolbar, setToolbar] = useState<'search' | 'filter'>()
  const knowledgeBar = null
  const moreButton = useRef<HTMLButtonElement>(null)
  // ⌘F focuses 搜索消息 in the view header (Cadora Channels 当前视图标题).
  useEffect(() => {
    if (!desktop || tab !== 'chat') return
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        const input = document.querySelector<HTMLInputElement>('#group-chat-search input')
        if (!input) return
        event.preventDefault()
        input.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [desktop, tab])
  const createTask = bots.data && <NewTaskButton projectId={pid} bots={team} iconOnly={!desktop} />
  const renderBoard = (list: NonNullable<typeof tasks.data>) => (
    <TaskBoard
      projectId={pid}
      mergeSpaceIds={project.data?.settings.devSpaces}
      tasks={list}
      toolbar={toolbar}
      onToolbarChange={setToolbar}
      filters={boardFilters}
      onFiltersChange={setBoardFilters}
      bots={onRecord.data}
      headerAction={createTask}
      emptyAction={<Action variant="primary" nativeButton={false} render={<Link to="/p/$pid/pm" params={{ pid }} />}>{t('group.goPm')}</Action>}
    />
  )
  const items = new Map(tasks.data?.map(task => [task.id, task]))
  const boardTotal = useMemo(() => tasks.data ? boardCardCount(tasks.data) : undefined, [tasks.data])
  const recent = [...(timeline.data ?? [])].reverse()
  const dispatched = recent.filter(m => m.kind === 'dispatch_batch' || m.kind === 'dispatch')
  const allReferenced = new Set(recent.flatMap(messageTasks))
  const referenced = new Set(dispatched.flatMap(messageTasks))
  if (filtering || (!desktop && mobileFilterOpen)) allReferenced.forEach(id => referenced.add(id))
  if (thread && allReferenced.has(thread)) referenced.add(thread)
  const threads = Array.from(referenced).flatMap(id => {
    const task = items.get(id)
    return task && task.state !== 'canceled' ? [task] : []
  })
  // Project-column tasks filter the chat even before they have a message (Cadora Channels G04).
  const current = threads.find(task => task.id === thread) ?? (thread ? items.get(thread) : undefined)
  const renderFilterChips = (list: typeof threads, onPick?: () => void) => (
    <>
      <Chip fill={desktop} pressed={!current} onPressedChange={() => {
        void setChatFilters(desktop ? { thread: undefined } : { thread: undefined, message: undefined })
        onPick?.()
      }}>全部消息</Chip>
      {list.map(task => {
        const blocked = task.state === 'parked' || task.state === 'paused'
        const running = task.parentActivity === 'running' || isRunningTask(task)
        const state = displayState(task)
        const label = task.parentActivity === 'running' ? t('parentSummary.active')
          : task.parentActivity === 'queued' ? t('parentSummary.queued') : groupTaskLabel(state, t(`taskState.${state}`))
        return <Chip fill={desktop} key={task.id} pressed={current === task} onPressedChange={() => { void setChatFilters({ thread: task.id }); onPick?.() }}>
          <span aria-hidden className={cn('size-2 rounded-full', blocked ? 'bg-warning' : running ? 'bg-running-ink' : task.state === 'ready' ? 'bg-info' : task.state === 'done' ? 'bg-success' : 'bg-muted-foreground')} />
          {task.id} {label}
        </Chip>
      })}
    </>
  )
  const taskEmpty = (task: Task) => {
    const queued = task.parentActivity ? task.parentActivity === 'queued' : task.state === 'ready' || task.state === 'triage'
    return <EmptyState scope="section" reason="new" title={queued ? '这项任务还在排队' : '这项任务还没有记录'}
      detail={queued ? '开始后，相关的群聊记录会显示在这里。' : '有新的进展时，记录会出现在这里。'}
      action={{ children: '返回全部消息', size: 'compact', variant: 'ghost', onClick: () => void setChatFilters({ thread: undefined }) }} />
  }
  return (
    <div data-group-chat-page={tab === 'chat' ? '' : undefined}
      className={cn('flex min-w-0 flex-col bg-sidebar lg:bg-background', scrollInMain ? 'min-h-full' : 'h-full')}>
      <section className={cn('relative flex min-h-0 flex-1 flex-col bg-background',
        !scrollInMain && (tab === 'chat' ? 'overflow-clip' : 'overflow-hidden'))}>
        <TabsRoot key={pid} value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          <Header>{(() => {
            const team = bots.data ?? []
            const projectName = name.split(' · ')[0] || pid
            const working = workingCount(team, tasks.data)
            const header = {
              name: projectName, view: tab,
              avatar: team.length ? <TeamAvatar team={team} size={44} /> : undefined,
              status: `${team.length} 位成员 · ${working} 位正在工作`,
              active: working > 0,
              counts: { board: boardTotal, knowledge: knowledge.data?.docs.length },
            }
            return headerDesktop
              ? <DesktopProjectBar {...header}
                  statusSlot={tab === 'chat' && current ? (
                    <span className="frame-filter-chip" data-thread-chip="">
                      <span aria-hidden className="frame-filter-dot" />{current.id}
                      <span className="truncate text-(--ui-ink-2)">{current.title}</span>
                      <button type="button" aria-label="返回全部消息" onClick={() => void setChatFilters({ thread: undefined })}><X aria-hidden /></button>
                    </span>
                  ) : undefined}
                  actions={tab === 'chat' ? <>
                    <button type="button" className="frame-view-toggle" aria-label="筛选群聊" aria-pressed={filtering} onClick={() => toggleFilter(!filtering)}><ListFilter aria-hidden /></button>
                    <label className="frame-search" id="group-chat-search">
                      <Search aria-hidden />
                      <Control kind="input" type="search" aria-label="搜索消息" placeholder="搜索消息" value={query} onChange={e => setQuery(e.target.value)} />
                      {!query && <kbd>⌘F</kbd>}
                    </label>
                  </> : tab === 'automations' ? <>
                    <span className="text-(length:--ui-text-3) text-(--ui-ink-3)">北京时间</span>
                    <AutomationForm key={pid} projectId={pid} trigger={<Action variant="primary" size="compact" data-new-automation=""><Plus aria-hidden />新建自动化</Action>} />
                  </> : undefined} />
              : <MobileProjectBar {...header} actions={tab === 'chat' ? <>
                  <button type="button" ref={moreButton} className="iris-icon-btn" aria-label="搜索与筛选" aria-expanded={mobileFilterOpen} onClick={() => setMobileFilterOpen(v => !v)}><Search aria-hidden /></button>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<button type="button" className="iris-icon-btn" aria-label="更多" />}><Ellipsis aria-hidden /></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-40">
                      {tab === 'chat' && <DropdownMenuItem className="min-h-11 gt-trigger"
                        onClick={() => window.dispatchEvent(new Event('group-timeline-toggle'))}>消息时间轴</DropdownMenuItem>}
                      <DropdownMenuItem className="min-h-11" data-members-pill="" onClick={() => openMembers(pid)}>成员与动态</DropdownMenuItem>
                      <DropdownMenuItem className="min-h-11" onClick={() => navigate({ to: '/p/$pid/settings', params: { pid } })}>项目设置</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </> : tab === 'board' ? <>
                  <button type="button" className="iris-icon-btn" aria-label="搜索任务" aria-expanded={toolbar === 'search'} onClick={() => setToolbar(v => v === 'search' ? undefined : 'search')}><Search aria-hidden /></button>
                  {createTask}
                </> : tab === 'automations' ? <AutomationForm key={pid} projectId={pid} trigger={<button type="button" className="iris-icon-btn" aria-label="新建自动化" data-new-automation=""><Plus aria-hidden /></button>} />
                  : undefined} />
          })()}</Header>
          {!desktop && tab === 'chat' && current && (
            <div className="m-thread-bar" data-thread-chip="">
              <ListFilter aria-hidden />
              <span className="frame-filter-chip"><span aria-hidden className="frame-filter-dot" />{current.id}</span>
              <span className="min-w-0 flex-1 truncate">{current.title}</span>
              <button type="button" className="iris-icon-btn" aria-label="返回全部消息" onClick={() => void setChatFilters({ thread: undefined, message: undefined })}><X aria-hidden /></button>
            </div>
          )}
          {!desktop && tab === 'chat' && (
            <Popover open={mobileFilterOpen} onOpenChange={setMobileFilterOpen}>
              <PopoverContent anchor={moreButton} finalFocus={moreButton} aria-label="筛选群聊" className="w-[min(24rem,calc(100vw-1.5rem))]">
                <div className="flex flex-col gap-3">
                  <div
                    id="group-chat-filter"
                    className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar"
                    role="group"
                    aria-label="筛选群聊"
                  >
                    {renderFilterChips(threads, () => setMobileFilterOpen(false))}
                  </div>
                  <div id="group-chat-search">
                    <Control
                      kind="input"
                      type="search"
                      aria-label="搜索消息"
                      placeholder="搜索消息"
                      value={query}
                      onChange={e => setQuery(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) setMobileFilterOpen(false)
                      }}
                    />
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          )}
          {tab === 'chat' && <TabsContent value="chat" data-chat-layout="group" className="flex min-h-0 flex-col">
            <ChatPane
              layout="group"
              conversationId={`group:${pid}`}
              placeholder={project.data?.name ? t('group.placeholderNamed', { project: project.data.name.split(' · ')[0] }) : t('group.placeholder')}
              onSent={() => { toggleFilter(false); setMobileFilterOpen(false) }}
              extra={bots.data && <NewTaskButton projectId={pid} bots={team} headless />}
              aboveComposer={!desktop && current ? (
                <p className="frame-thread-note" role="status">正在查看 {current.id}，引用消息可指定任务</p>
              ) : desktop && current ? (
                <p className="frame-thread-note" role="status"><ListFilter aria-hidden />当前仅显示 {current.id} 的记录
                  <button type="button" onClick={() => void setChatFilters({ thread: undefined })}>返回全部消息</button></p>
               ) : !desktop && bots.data?.length ? <MembersPill team={bots.data} tasks={tasks.data} onClick={() => openMembers(pid)} /> : undefined}
              topSlot={
                <>
                  {desktop && filtering && <SubHeaderBar pinned={false} id="group-chat-filter" className="group-chat-column flex min-w-0 shrink-0 items-center gap-2 no-scrollbar overflow-x-auto py-2" role="group" aria-label="筛选群聊">
                    {renderFilterChips(threads)}
                  </SubHeaderBar>}
                </>
              }
            >
              {/* A task filter keeps its own empty state even when the whole chat is still empty (M08). */}
              <QueryView query={timeline} loading={<ListSkeleton rows={5} />} empty={current ? taskEmpty(current) : <EmptyState scope="section" reason="new" title={t('chat.empty')} detail={t('group.emptyChat')} />}>
                {list => {
                  const term = query.trim().toLowerCase()
                  const matches = groupDispatches(list).filter(m => {
                    if (current && !messageTasks(m).includes(current.id)) return false
                    if (!term) return true
                    const fields = m.kind === 'dispatch_batch' && Array.isArray(m.items) ? m.items.flatMap(item => Object.values(item ?? {})) : Object.values(m)
                    return fields.join(' ').toLowerCase().includes(term)
                  })
                  if (!matches.length && current && !term && !list.some(m => messageTasks(m).includes(current.id))) return taskEmpty(current)
                  return matches.length ? <MessageList key={current?.id} groupLayout filtered={!!current || !!term} autoScroll jumpOffset="bottom-2" messages={matches} quoteFrom={groupDispatches(list)} tasks={tasks.data} projectId={pid} onTaskClick={goTask} focusMessageId={focusMessageId} onFocusMessageHandled={clearFocusMessage} /> : <EmptyState scope="section" reason="filtered" title="没有匹配的消息" detail="试试其他任务或关键词"
                    action={{ children: '清除筛选', size: 'compact', onClick: () => void setChatFilters({ thread: undefined, message: undefined }) }} />
                }}
              </QueryView>
            </ChatPane>
          </TabsContent>}
          {tab === 'board' && <TabsContent value="board" className="min-h-0">
            <div className="min-w-0">
              {tasks.data && <ButtonPreview className="px-4 lg:px-6" variants={['primary']} />}
              <QueryView
                query={tasks}
                loading={<TaskBoardSkeleton desktop={desktop} headerAction={createTask} />}
                error={retry => <TaskBoardError desktop={desktop} onRetry={retry} headerAction={createTask} />}
                empty={renderBoard([])}
              >
                {renderBoard}
              </QueryView>
            </div>
          </TabsContent>}
          <TabsContent value="knowledge" className="min-h-0">
            {tab === 'knowledge' && <KnowledgePanel pid={pid} toolbar={knowledgeBar} scrollInMain={scrollInMain} />}
          </TabsContent>
          {tab === 'automations' && <TabsContent value="automations">
            <AutomationList key={pid} projectId={pid} />
          </TabsContent>}
        </TabsRoot>
      </section>
    </div>
  )
}
