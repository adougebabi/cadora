import { ChipButton as Chip } from '@/components/ui/chip'
import { useIsDesktop } from '@/lib/use-desktop'
import { DesktopProjectBar, PROJECT_VIEWS, type ProjectView } from '@/components/layout/group-bar'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { SubHeaderBar } from '@/components/layout/sub-header-bar'
import { ScrollHeader } from '@/components/layout/scroll-header'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams, useRouter, useSearch } from '@tanstack/react-router'
import { SlidersHorizontal, Ellipsis, Moon, Search, Settings, Sun, UsersRound } from 'lucide-react'
import { Action, Control, EmptyState } from '@/components/patterns'
import { ListSkeleton, QueryView } from '@/components/common'
import { TabsRoot, TabsContent, TabsList } from '@/components/ui/tabs'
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
import { applyTheme, rememberGroupView, useUi } from '@/store/ui'
import { toggleThemeWithCircle } from '@/lib/theme-transition'
import { displayState } from '@/lib/queue'
import type { BoardFilters, GroupChatFilters } from '@/router'

const MOBILE_VIEW_LABELS: Record<ProjectView, string> = { chat: '群聊', board: '看板', knowledge: '知识', automations: '自动化' }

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
  const desktop = useIsDesktop('(min-width: 769px)')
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
  const setTheme = useUi(s => s.setTheme)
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
  const [knowledgeBar, setKnowledgeBar] = useState<HTMLDivElement | null>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  const createTask = bots.data && <NewTaskButton projectId={pid} bots={team} iconOnly={!desktop} />
  const renderBoard = (list: NonNullable<typeof tasks.data>) => (
    <TaskBoard
      projectId={pid}
      mergeSpaceIds={project.data?.settings.devSpaces}
      tasks={list}
      toolbar={toolbar}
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
  const current = threads.find(task => task.id === thread)
  const mobileFilterActive = Boolean(current || query.trim())
  const renderFilterChips = (list: typeof threads, onPick?: () => void) => (
    <>
      <Chip fill={desktop} pressed={!current} onPressedChange={() => {
        void setChatFilters(desktop ? { thread: undefined } : { thread: undefined, message: undefined })
        onPick?.()
      }}>全部消息</Chip>
      {list.map(task => {
        const blocked = task.state === 'parked' || task.state === 'paused'
        const running = isRunningTask(task)
        return <Chip fill={desktop} key={task.id} pressed={current === task} onPressedChange={() => { void setChatFilters({ thread: task.id }); onPick?.() }}>
          <span aria-hidden className={cn('size-2 rounded-full', blocked ? 'bg-warning' : running ? 'bg-running-ink' : task.state === 'ready' ? 'bg-info' : task.state === 'done' ? 'bg-success' : 'bg-muted-foreground')} />
          {task.id} {groupTaskLabel(displayState(task), t(`taskState.${displayState(task)}`))}
        </Chip>
      })}
    </>
  )
  const menu = <>
    <DropdownMenuItem onClick={() => openMembers(pid)}><UsersRound />{t('group.members')}</DropdownMenuItem>
    {desktop && <DropdownMenuItem onClick={(e) => {
      const nextDark = !document.documentElement.classList.contains('dark')
      const next = nextDark ? 'dark' : 'light'
      toggleThemeWithCircle(() => {
        setTheme(next)
        applyTheme(next)
      }, e.currentTarget, nextDark)
    }}><Moon className="dark:hidden" /><Sun className="hidden dark:block" />切换主题</DropdownMenuItem>}
    <DropdownMenuItem onClick={() => navigate({ to: '/p/$pid/settings', params: { pid } })}><Settings />{t('group.settings')}</DropdownMenuItem>
  </>
  const onlineBots = bots.data?.filter(b => b.status !== 'offline')
  const onlineCount = onlineBots?.length
  const onlineStatusIncomplete = bots.data?.some(bot => bot.status == null)
  const onlineLabel = onlineStatusIncomplete ? '在线数量未知（缺少在线状态）'
    : onlineCount !== undefined ? `${onlineCount} 个智能体在线`
      : bots.isPending ? '正在读取在线状态…' : '在线数量未知（读取失败）'
  const onlineNames = onlineBots?.map(bot => bot.name.replace(/ Bot$/i, '')).join(', ')
  const boardCountLabel = boardTotal ?? (tasks.isPending ? '加载中…' : '未知')
  const projectName = name.split(' · ')[0] || pid
  const knowledgeStatus = knowledge.data ? '.cadora/ 实时规则库'
    : knowledge.isPending ? '正在读取项目知识…'
      : knowledge.isError ? '项目知识状态未知（读取失败）' : '没有可用的项目知识'
  const subtitle = tab === 'knowledge'
    ? knowledgeStatus
    : tab === 'board' && tasks.isError && boardTotal === undefined ? '任务数量未知（读取失败）'
      : tab === 'chat' && onlineNames && !onlineStatusIncomplete ? `${onlineLabel} · ${onlineNames}` : onlineLabel
  const hasPendingKnowledge = knowledge.data?.proposals.some(proposal => proposal.state === 'open')
  const knownOnlineCount = onlineStatusIncomplete ? undefined : onlineCount
  const tabletStatus = {
    online: knownOnlineCount === undefined ? onlineLabel : `在线智能体 ${knownOnlineCount}`,
    onlineCount: knownOnlineCount,
    board: boardCountLabel,
    knowledge: knowledge.data?.docs.length ?? (knowledge.isPending ? '加载中…' : '未知'),
    pendingKnowledge: hasPendingKnowledge,
  }
  const newAutomation = <AutomationForm key={pid} projectId={pid}
    trigger={<Action variant="ghost" className="-my-(--ui-space-12) min-h-(--ui-control-h-touch) px-0 text-(length:--ui-text-detail) font-medium whitespace-nowrap text-(--ui-primary-ink) [--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] hover:underline">新建自动化</Action>} />
  return (
    <div data-group-chat-page={tab === 'chat' ? '' : undefined}
      className={cn('flex min-w-0 flex-col bg-sidebar lg:bg-background', scrollInMain ? 'min-h-full' : 'h-full')}>
      <section className={cn('relative flex min-h-0 flex-1 flex-col bg-background',
        !scrollInMain && (tab === 'chat' ? 'overflow-clip' : 'overflow-hidden'))}>
        <TabsRoot key={pid} value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          <Header>{desktop ? (
            <DesktopProjectBar online={onlineCount} name={projectName} view={tab}
              avatar={bots.data?.length ? <TeamAvatar team={bots.data} size={44} /> : undefined} boardCount={boardTotal} knowledgeCount={knowledge.data?.docs.length} tabletStatus={tabletStatus}
              actions={<>
                {tab !== 'automations' && <Action variant="ghost" iconOnly aria-label="搜索" onClick={async () => {
                  if (tab === 'chat') toggleFilter(true)
                  if (tab === 'knowledge') await navigate({
                    from: '/p/$pid/knowledge', to: '/p/$pid/knowledge', params: { pid },
                    search: previous => ({ ...previous, tab: 'library', doc: undefined }),
                  })
                  requestAnimationFrame(() => document.querySelector<HTMLInputElement>(tab === 'chat' ? '[aria-label="搜索消息"]' : tab === 'knowledge' ? '[aria-label="搜索知识"]' : '#board-search')?.focus())
                }}><Search /></Action>}
                {bots.data?.length ? <Action variant="secondary" size="compact" data-members-pill aria-label={`项目成员 ${bots.data.length}`} onClick={() => openMembers(pid)}>
                  <TeamAvatar team={bots.data} size={24} /><span className="tabular-nums">{bots.data.length}</span>
                </Action> : null}
                <Action variant="ghost" iconOnly aria-label="项目设置" onClick={() => navigate({ to: '/p/$pid/settings', params: { pid } })}><Settings /></Action>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Action variant="ghost" iconOnly aria-label="更多" />}><Ellipsis /></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44 rounded-xl p-1.5 [&_[data-slot=dropdown-menu-item]]:min-h-11 [&_[data-slot=dropdown-menu-item]]:gap-2.5 [&_[data-slot=dropdown-menu-item]]:px-2.5">
                    {menu}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>}
            />
          ) : (<div className="sticky top-0 z-30 shrink-0 bg-background" data-mobile-project-head>
            <MobilePageHeader testId="group-bar" className="static"
              title={projectName} subtitle={subtitle}
              leading={bots.data?.length ? <TeamAvatar team={bots.data} size={40} /> : undefined}
              back="home"
              actions={<>
                {tab === 'board' && <Action variant="ghost" iconOnly aria-label="搜索" aria-expanded={toolbar === 'search'} onClick={() => setToolbar(toolbar === 'search' ? undefined : 'search')}><Search /></Action>}
                {tab === 'knowledge' && <div ref={setKnowledgeBar} className="contents" />}
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Action ref={moreButton} variant="ghost" iconOnly aria-label="更多" className="relative" />}>
                    <Ellipsis />
                    {tab === 'chat' && mobileFilterActive && <span className="pointer-events-none absolute top-1.5 end-1.5 size-2 rounded-full bg-primary" aria-hidden />}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44 rounded-xl p-1.5">
                    {(tab === 'chat' || tab === 'board') && (
                      <DropdownMenuItem onClick={() => tab === 'chat' ? setMobileFilterOpen(true) : setToolbar(toolbar === 'filter' ? undefined : 'filter')}>
                        <SlidersHorizontal />{tab === 'chat' ? '筛选群聊' : '筛选任务'}
                      </DropdownMenuItem>
                    )}
                    {(tab === 'chat' || tab === 'board') && <DropdownMenuSeparator />}
                    {menu}
                  </DropdownMenuContent>
                </DropdownMenu>
                {tab === 'board' && createTask}
              </>}
            />
            <TabsList label="项目导航" value={tab} fill data-testid="group-view-tabs"
              className="bg-background px-(--ui-space-8)"
              items={PROJECT_VIEWS.map(({ value, label }) => ({
                value,
                label: MOBILE_VIEW_LABELS[value],
                accessibleLabel: value === 'chat' ? '项目群聊' : value === 'board' ? `${label} ${boardCountLabel}` : value === 'knowledge' && hasPendingKnowledge ? `${label} 待审` : label,
                suffix: value === 'board' ? <span className="text-(length:--ui-text-3) tabular-nums" aria-hidden>{boardTotal ?? ''}</span>
                  : value === 'knowledge' ? <span className="text-(length:--ui-text-3) tabular-nums" aria-hidden>{hasPendingKnowledge ? '待审' : knowledge.data?.docs.length ?? ''}</span>
                  : undefined,
              }))}
            />
          </div>)}</Header>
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
              placeholder={t('group.placeholder')}
              onSent={() => { toggleFilter(false); setMobileFilterOpen(false) }}
              extra={bots.data && <NewTaskButton projectId={pid} bots={team} headless />}
              aboveComposer={bots.data?.length ? <MembersPill team={bots.data} onClick={() => openMembers(pid)} /> : undefined}
              topSlot={
                <>
                  {desktop && (filtering || current || dispatched.length > 0) && <SubHeaderBar pinned={false} id="group-chat-filter" className="flex min-w-0 shrink-0 items-center gap-2 no-scrollbar overflow-x-auto px-3 py-2 sm:px-5 lg:reading-width lg:px-0" role="group" aria-label="筛选群聊">
                    {renderFilterChips(filtering ? threads : threads.filter((task, i) => i < 3 || task === current))}
                  </SubHeaderBar>}
                  {desktop && (filtering || query) && <div id="group-chat-search" className="shrink-0 px-3 py-2 sm:px-5 lg:reading-width lg:px-0">
                    <Control kind="input" type="search" aria-label="搜索消息" placeholder="搜索消息" value={query} onChange={e => setQuery(e.target.value)} />
                  </div>}
                </>
              }
            >
              <QueryView query={timeline} loading={<ListSkeleton rows={5} />} empty={<EmptyState scope="section" reason="new" title={t('chat.empty')} detail={t('group.emptyChat')} />}>
                {list => {
                  const term = query.trim().toLowerCase()
                  const matches = groupDispatches(list).filter(m => {
                    if (current && !messageTasks(m).includes(current.id)) return false
                    if (!term) return true
                    const fields = m.kind === 'dispatch_batch' && Array.isArray(m.items) ? m.items.flatMap(item => Object.values(item ?? {})) : Object.values(m)
                    return fields.join(' ').toLowerCase().includes(term)
                  })
                  return matches.length ? <MessageList key={current?.id} groupLayout autoScroll jumpOffset="bottom-2" messages={matches} tasks={tasks.data} projectId={pid} onTaskClick={goTask} focusMessageId={focusMessageId} onFocusMessageHandled={clearFocusMessage} /> : <EmptyState scope="section" reason="filtered" title="没有匹配的消息" detail="试试其他任务或关键词"
                    action={{ children: '清除筛选', size: 'compact', onClick: () => void setChatFilters({ thread: undefined, message: undefined }) }} />
                }}
              </QueryView>
            </ChatPane>
          </TabsContent>}
          {tab === 'board' && <TabsContent value="board" className="min-h-0">
            <div className="min-w-0 lg:px-6">
              {tasks.data && <ButtonPreview className="px-3 lg:px-0" variants={['primary']} />}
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
            <AutomationList key={pid} projectId={pid} newAutomation={newAutomation} />
          </TabsContent>}
        </TabsRoot>
      </section>
    </div>
  )
}
