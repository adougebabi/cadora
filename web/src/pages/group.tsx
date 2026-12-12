import { TeamAvatar } from '@/components/bot/avatar'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { Bell, ClipboardList, Menu, MessageSquare, Moon, Search, Settings, Sun, UsersRound, BookOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ListSkeleton, QueryView } from '@/components/common'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { groupTaskLabel } from '@/lib/status'
import { laneOf } from '@/lib/queue'
import { cn } from '@/lib/utils'
import { TaskBoard, TaskBoardError, TaskBoardSkeleton } from '@/components/task'
import { NewTaskButton } from '@/components/task/new-task'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { useBots, useTeam, useMarkRead, useMessages, useProject, useTasks } from '@/lib/queries'
import type { Message, EventMessage } from '@/lib/types'
import { useUi } from '@/store/ui'

// Start events from the server contain only text. Keep the first start next to
// its dispatch even when other tasks were dispatched in the meantime.
function groupDispatches(messages: Message[]) {
  const pending = new Map<string, string>()
  const starts = new Map<string, EventMessage>()
  const rows: Message[] = []
  for (const m of messages) {
    if (m.kind === 'dispatch') pending.set(m.taskId, m.id)
    if (m.kind === 'event' && !m.handoff) {
      const match = m.text.match(/^(T-\d+) 开始开发[：:]\s*(.+?)[（(](.+? @ .+?)[）)](.*)$/)
      if (match) {
        const [, taskId, bot, runtime, suffix] = match
        const event = { ...m, taskId, developmentStart: true, text: `${taskId} 开始开发: ${bot.trim()} (${runtime})${suffix}` }
        const dispatch = pending.get(taskId)
        if (dispatch) starts.set(dispatch, event)
        else rows.push(event)
        pending.delete(taskId)
        continue
      }
    }
    rows.push(m)
  }
  return rows.flatMap(m => {
    const start = starts.get(m.id)
    return start ? [m, start] : [m]
  })
}

export default function GroupPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/group' })
  const project = useProject(pid)
  const bots = useTeam(pid)
  const onRecord = useBots(pid)
  const tasks = useTasks(pid)
  // The open tab lives in the URL, so a refresh or a shared link keeps it (ui-spec I-18).
  const search = useSearch({ from: '/p/$pid/group' })
  const tab = search.tab ?? 'chat'
  const timeline = useMessages(`group:${pid}`, tab === 'chat')
  // The board's label filter rides along in the URL too, so it survives a refresh and switching tabs.
  const setTab = (v: 'chat' | 'board') => navigate({
    to: '/p/$pid/group', params: { pid },
    search: (prev) => ({ ...prev, tab: v === 'board' ? v : undefined }), replace: true,
  })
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
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const team = bots.data ?? []
  const createTask = bots.data && <NewTaskButton projectId={pid} bots={team} />
  const renderBoard = (list: NonNullable<typeof tasks.data>) => (
    <TaskBoard
      projectId={pid}
      tasks={list}
      label={search.label}
      onLabelChange={setLabel}
      bots={onRecord.data ?? []}
      headerAction={createTask}
      emptyAction={<Button size="touch" render={<Link to="/p/$pid/pm" params={{ pid }} />}>{t('group.goPm')}</Button>}
    />
  )
  const items = tasks.data?.filter(task => !task.parentId && task.state !== 'canceled') ?? []
  const referenced = new Set(timeline.data?.flatMap(m => 'taskId' in m && m.taskId ? [m.taskId] : []))
  const threads = items.filter(task => referenced.has(task.id)).slice(0, 4)
  const current = threads.find(task => task.id === thread)
  return (
    <div className="flex h-dvh min-w-0 flex-col bg-sidebar lg:pt-3.5 lg:pe-3.5">
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background lg:rounded-t-xl lg:border lg:border-b-0">
        <header className="flex min-h-16 shrink-0 items-center gap-1 border-b bg-toolbar px-2 sm:gap-2 sm:px-5">
          <Button variant="ghost" size="icon-touch" className="lg:hidden" aria-label="项目导航" render={<Link to="/" />}><Menu /></Button>
          <span className="hidden size-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary sm:grid">{team.length ? <TeamAvatar team={team} size={34} /> : <UsersRound className="size-5" />}</span>
          <div className="relative min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-semibold">{name.endsWith('项目') ? name + '组' : t('home.groupTitle', { project: name })}</h1>
            <button className="block max-w-full truncate rounded-sm text-xs text-muted-foreground after:absolute after:inset-x-0 after:-inset-y-1 hover:text-foreground focus-visible:outline-2" onClick={() => openMembers(pid)}>
              <span className="hidden sm:inline">多 Agent 协同群 · </span>{team.filter(b => b.status !== 'offline').length} 个智能体在线<span className="hidden lg:inline">　{team.map(b => b.name).join('、')}</span>
            </button>
          </div>
          <div className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
            <Button variant="ghost" size="icon-touch" aria-label="搜索" onClick={() => tab === 'board' ? document.getElementById('board-search')?.focus() : setSearching(!searching)}><Search /></Button>
            <Button variant="ghost" size="icon-touch" className="hidden sm:flex" aria-label={t('group.members')} onClick={() => openMembers(pid)}><UsersRound /></Button>
            <Button variant="ghost" size="icon-touch" className="hidden sm:flex" aria-label="项目知识" render={<Link to="/p/$pid/knowledge" params={{ pid }} />}><BookOpen /></Button>
            <Button variant="ghost" size="icon-touch" className="hidden sm:flex" aria-label="公共收件箱" render={<Link to="/inbox" />}><Bell /></Button>
            <Button variant="ghost" size="icon-touch" aria-label="切换主题" onClick={() => setTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark')}><Moon className="dark:hidden" /><Sun className="hidden dark:block" /></Button>
            <Button variant="ghost" size="icon-touch" aria-label={t('group.settings')} render={<Link to="/p/$pid/settings" params={{ pid }} />}><Settings /></Button>
          </div>
        </header>
        <Tabs key={pid} value={tab} onValueChange={value => setTab(value === 'board' ? 'board' : 'chat')} className="min-h-0 flex-1 gap-0">
          <div className="flex h-11 shrink-0 items-center border-b bg-toolbar px-3 sm:px-4">
            <TabsList variant="line" aria-label={t('group.view')} className="gap-4">
              <TabsTrigger value="chat" className="min-h-11 after:bg-primary! after:bottom-0!"><MessageSquare />群聊</TabsTrigger>
              <TabsTrigger value="board" className="min-h-11 after:bottom-0!"><ClipboardList />任务看板 ({items.length})</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="chat" className="min-h-0">
            <ChatDropZone conversationId={`group:${pid}`} className="flex h-full min-h-0 flex-col">
              <div className="flex shrink-0 flex-wrap items-center gap-1 border-b bg-toolbar px-2 py-1.5 sm:gap-1.5 sm:px-5" role="group" aria-label="筛选群聊">
                <button className="filter-chip" aria-pressed={!current} onClick={() => setThread('')}>全部消息</button>
                {threads.map(task => {
                  const blocked = task.state === 'parked' || task.state === 'paused'
                  const running = laneOf(task) === 'doing'
                  return <button key={task.id} className="filter-chip" aria-pressed={current === task} onClick={() => setThread(task.id)}>
                    <span className={cn('size-2 rounded-full', blocked ? 'bg-warning' : running ? 'bg-info' : task.state === 'done' ? 'bg-success' : 'bg-muted-foreground')} />
                    {task.id} {groupTaskLabel(task.state, t(`taskState.${task.state}`))}
                  </button>
                })}
                {searching && <Input type="search" autoFocus aria-label="搜索消息" placeholder="搜索消息" value={query} onChange={e => setQuery(e.target.value)} className="w-full sm:w-48" />}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <QueryView query={timeline} loading={<ListSkeleton rows={5} />} empty={<EmptyState title={t('chat.empty')} detail={t('group.emptyChat')} />}>
                  {list => {
                    const matches = groupDispatches(list).filter(m => (!current || ('taskId' in m && m.taskId === current.id)) && (!searching || Object.values(m).join(' ').toLowerCase().includes(query.trim().toLowerCase())))
                    return matches.length ? <MessageList key={current?.id} autoScroll jumpOffset="bottom-2" messages={matches} tasks={tasks.data} projectId={pid} onTaskClick={goTask} /> : <EmptyState title="没有匹配的消息" detail="试试其他任务或关键词" />
                  }}
                </QueryView>
              </div>
              <Composer conversationId={`group:${pid}`} placeholder="说点什么…"
                onSent={() => { setThread(''); setSearching(false); setQuery('') }}
              />
            </ChatDropZone>
          </TabsContent>
          <TabsContent value="board" className="min-h-0 overflow-y-auto">
            <QueryView
              query={tasks}
              loading={<TaskBoardSkeleton headerAction={createTask} />}
              error={retry => <TaskBoardError onRetry={retry} headerAction={createTask} />}
              empty={renderBoard([])}
            >
              {renderBoard}
            </QueryView>
          </TabsContent>
        </Tabs>
      </section>
    </div>
  )
}
