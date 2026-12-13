import { useIsDesktop } from '@/lib/use-desktop'
import { GroupBar } from '@/components/layout/group-bar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { BookOpen, ClipboardList, SlidersHorizontal, Bell, Ellipsis, ListOrdered, Moon, Search, Settings, Sun, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ListSkeleton, QueryView } from '@/components/common'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { groupTaskLabel } from '@/lib/status'
import { isRunningTask } from '@/lib/queue'
import { cn } from '@/lib/utils'
import { TaskQueue, TaskBoard, TaskBoardError, TaskBoardSkeleton } from '@/components/task'
import { NewTaskButton } from '@/components/task/new-task'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { useBots, useTeam, useKnowledge, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import { groupDispatches, messageTasks } from '@/components/chat/group-message'
import KnowledgePanel from './knowledge'
import { rememberGroupView, useUi, type GroupView } from '@/store/ui'

export default function GroupPage() {
  const { pid } = useParams({ from: '/p/$pid/group' })
  const search = useSearch({ from: '/p/$pid/group' })
  return <GroupView pid={pid} tab={search.tab ?? 'chat'} label={search.label} />
}

export function KnowledgePage() {
  const { pid } = useParams({ from: '/p/$pid/knowledge' })
  return <GroupView pid={pid} tab="knowledge" />
}

function GroupView({ pid, tab, label }: { pid: string; tab: 'chat' | 'board' | 'queue' | 'knowledge'; label?: string }) {
  const { t } = useTranslation()
  const project = useProject(pid)
  const bots = useTeam(pid)
  const onRecord = useBots(pid)
  const tasks = useTasks(pid)
  const timeline = useMessages(`group:${pid}`, tab === 'chat')
  // The board's label filter rides along in the URL too, so it survives a refresh and switching tabs.
  const setTab = (value: unknown) => {
    setToolbar(undefined)
    if (value === 'knowledge') return navigate({ to: '/p/$pid/knowledge', params: { pid }, search: desktop ? {} : {tab:'library'} })
    return navigate({
      to: '/p/$pid/group', params: { pid },
      search: { tab: value === 'board' ? 'board' : undefined, label }, replace: tab !== 'knowledge',
    })
  }
  const setLabel = (label?: string) => navigate({
    to: '/p/$pid/group', params: { pid }, search: { tab: 'board', label }, replace: true,
  })
  const openMembers = useUi((s) => s.openMembers)
  const navigate = useNavigate()
  const markRead = useMarkRead()
  const lastId = tab === 'chat' ? [...(timeline.data ?? [])].reverse().find((m) => !(m.kind === 'text' && m.localStatus))?.id : undefined
  useEffect(() => {
    if (lastId) markRead.mutate(`group:${pid}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId])
  const name = project.data?.name ?? ''
  const goTask = (tid: string) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })
  const setTheme = useUi(s => s.setTheme)
  const [thread, setThread] = useState('')
  // ui-design-language 二.3: the task filter bar stays folded until the filter button opens it.
  const [filtering, setFiltering] = useState(false)
  const [query, setQuery] = useState('')
  const toggleFilter = (open: boolean) => {
    setFiltering(open)
    if (!open) { setThread(''); setQuery('') }
  }
  const view: GroupView = tab === 'queue' ? 'board' : tab
  useEffect(() => rememberGroupView(pid, view), [pid, view])
  const knowledge = useKnowledge(pid)
  const team = bots.data ?? []
  const desktop = useIsDesktop('(min-width: 769px)')
  const [toolbar, setToolbar] = useState<'search' | 'filter'>()
  const [knowledgeBar, setKnowledgeBar] = useState<HTMLDivElement | null>(null)
  const createTask = bots.data && <NewTaskButton projectId={pid} bots={team} />
  const renderBoard = (list: NonNullable<typeof tasks.data>) => (
    <TaskBoard
      projectId={pid}
      tasks={list}
      toolbar={toolbar}
      label={label}
      onLabelChange={setLabel}
      bots={onRecord.data ?? []}
      headerAction={createTask}
      emptyAction={<Button size="touch" render={<Link to="/p/$pid/pm" params={{ pid }} />}>{t('group.goPm')}</Button>}
    />
  )
  const items = tasks.data?.filter(task => !task.parentId && task.state !== 'canceled') ?? []
  const referenced = new Set(timeline.data?.flatMap(messageTasks))
  const threads = items.filter(task => referenced.has(task.id)).slice(0, 4)
  const current = threads.find(task => task.id === thread)
  const menu = <>
    {/* T-191: the board toolbar keeps one row, so the queue view moves here. */}
    {view === 'board' && <DropdownMenuItem onClick={() => navigate({ to: '/p/$pid/group', params: { pid }, search: { tab: 'queue', label } })}><ListOrdered />任务队列</DropdownMenuItem>}
    <DropdownMenuItem onClick={() => openMembers(pid)}><UsersRound />{t('group.members')}</DropdownMenuItem>
    {desktop && <>
      <DropdownMenuItem onClick={() => navigate({ to: '/inbox' })}><Bell />公共收件箱</DropdownMenuItem>
      <DropdownMenuItem onClick={() => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')}><Moon className="dark:hidden" /><Sun className="hidden dark:block" />切换主题</DropdownMenuItem>
    </>}
    <DropdownMenuItem onClick={() => navigate({ to: '/p/$pid/settings', params: { pid } })}><Settings />{t('group.settings')}</DropdownMenuItem>
  </>
  return (
    <div className="flex h-full min-w-0 flex-col bg-sidebar lg:pt-3.5 lg:pe-3.5">
      <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background lg:rounded-t-xl lg:border lg:border-b-0">
        <GroupBar menu={menu} online={bots.data?.filter(b => b.status !== 'offline').length} name={name} view={view} onChange={setTab} boardCount={tasks.data ? items.length : undefined} knowledgeCount={knowledge.data?.docs.length}
          actions={<>
            {!desktop && tab === 'chat' && <>
              <Button variant="ghost" size="icon-touch" className="relative" aria-label="看板" onClick={() => setTab('board')}>
                <ClipboardList />
                {tasks.data && <span className="absolute -top-0.5 -end-0.5 min-w-4 rounded-full bg-primary px-1 text-xs leading-4 text-primary-foreground">{items.length}</span>}
              </Button>
              <Button variant="ghost" size="icon-touch" aria-label="知识" onClick={() => setTab('knowledge')}><BookOpen /></Button>
            </>}
            {!desktop && tab === 'knowledge' && <div ref={setKnowledgeBar} className="flex gap-1" />}
            {!desktop && tab === 'chat' && <Button variant="ghost" size="icon-touch" aria-label="筛选" aria-expanded={filtering} aria-controls="group-chat-filter"
              className={cn(filtering && 'bg-[#4F46E5]/[0.08] text-[#4F46E5] dark:bg-primary/15 dark:text-primary')} onClick={() => toggleFilter(!filtering)}><SlidersHorizontal /></Button>}
            {!desktop && tab === 'board' && <>
              <Button variant="ghost" size="icon-touch" aria-label="筛选" aria-expanded={toolbar === 'filter'} onClick={() => setToolbar(toolbar === 'filter' ? undefined : 'filter')}><SlidersHorizontal /></Button>
              <Button variant="ghost" size="icon-touch" aria-label="搜索" aria-expanded={toolbar === 'search'} onClick={() => setToolbar(toolbar === 'search' ? undefined : 'search')}><Search /></Button>
              {createTask}
            </>}
            {desktop && <>
              <Button variant="ghost" size="icon-touch" aria-label="搜索" onClick={async () => {
                if (tab === 'chat') toggleFilter(true)
                if (tab === 'knowledge') await navigate({to:'/p/$pid/knowledge', params:{pid}, search:{tab:'library'}})
                if (tab === 'queue') await setTab('board')
                requestAnimationFrame(() => document.querySelector<HTMLInputElement>(tab === 'chat' ? '[aria-label="搜索消息"]' : tab === 'knowledge' ? '[aria-label="搜索规则"]' : '#board-search')?.focus())
              }}><Search /></Button>
              <Button variant="ghost" size="icon-touch" aria-label="项目设置" onClick={() => navigate({ to: '/p/$pid/settings', params: { pid } })}><Settings /></Button>
            </>}
            {desktop && <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-touch" aria-label="更多" />}><Ellipsis /></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44 rounded-xl p-1.5 [&_[data-slot=dropdown-menu-item]]:min-h-11 [&_[data-slot=dropdown-menu-item]]:gap-2.5 [&_[data-slot=dropdown-menu-item]]:px-2.5">
                {menu}
              </DropdownMenuContent>
            </DropdownMenu>}
          </>}
        />
        <Tabs key={pid} value={view} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
          {view === 'chat' && <TabsContent value="chat" className="min-h-0">
            <ChatDropZone conversationId={`group:${pid}`} className="flex h-full min-h-0 flex-col">
              {filtering && <div id="group-chat-filter" className="flex shrink-0 flex-wrap items-center gap-2 bg-background px-3 pb-2 pt-1 lg:gap-1.5 sm:px-5" role="group" aria-label="筛选群聊">
                <button className="filter-chip" aria-pressed={!current} onClick={() => setThread('')}>全部消息</button>
                {threads.map(task => {
                  const blocked = task.state === 'parked' || task.state === 'paused'
                  const running = isRunningTask(task)
                  return <button key={task.id} className="filter-chip" aria-pressed={current === task} onClick={() => setThread(task.id)}>
                    <span className={cn('size-2 rounded-full', blocked ? 'bg-warning' : running ? 'bg-info' : task.state === 'done' ? 'bg-success' : 'bg-muted-foreground')} />
                    {task.id} {groupTaskLabel(task.state, t(`taskState.${task.state}`))}
                  </button>
                })}
                <Input type="search" aria-label="搜索消息" placeholder="搜索消息" value={query} onChange={e => setQuery(e.target.value)} className="w-full sm:w-48" />
              </div>}
              <div id="group-chat-scroll" className="min-h-0 flex-1 overflow-y-auto">
                <QueryView query={timeline} loading={<ListSkeleton rows={5} />} empty={<EmptyState title={t('chat.empty')} detail={t('group.emptyChat')} />}>
                  {list => {
                    const term = filtering && query.trim().toLowerCase()
                    const matches = groupDispatches(list).filter(m => {
                      if (current && !messageTasks(m).includes(current.id)) return false
                      if (!term) return true
                      const fields = m.kind === 'dispatch_batch' && Array.isArray(m.items) ? m.items.flatMap(item => Object.values(item ?? {})) : Object.values(m)
                      return fields.join(' ').toLowerCase().includes(term)
                    })
                    return matches.length ? <MessageList key={current?.id} autoScroll jumpOffset="bottom-2" messages={matches} tasks={tasks.data} projectId={pid} onTaskClick={goTask} /> : <EmptyState title="没有匹配的消息" detail="试试其他任务或关键词" />
                  }}
                </QueryView>
              </div>
              <Composer conversationId={`group:${pid}`} placeholder={t('group.placeholder')}
                onSent={() => toggleFilter(false)}
              />
            </ChatDropZone>
          </TabsContent>}
          {view === 'board' && <TabsContent value="board" className="min-h-0 overflow-y-auto">
            <QueryView
              query={tasks}
              loading={<TaskBoardSkeleton headerAction={createTask} />}
              error={retry => <TaskBoardError onRetry={retry} headerAction={createTask} />}
              empty={tab === 'queue' ? <TaskQueue tasks={[]} pid={pid} label={label} /> : renderBoard([])}
            >
              {tab === 'queue' ? list => <TaskQueue tasks={list} pid={pid} label={label} /> : renderBoard}
            </QueryView>
          </TabsContent>}
          <TabsContent value="knowledge" className="min-h-0">
            {tab === 'knowledge' && <KnowledgePanel pid={pid} toolbar={knowledgeBar} />}
          </TabsContent>
        </Tabs>
      </section>
    </div>
  )
}
