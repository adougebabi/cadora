import { useEffect } from 'react'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { BookOpen, GitBranch, ListChecks, Menu, MessageSquare, Moon, Search, Settings2, Sun, Terminal, TriangleAlert } from 'lucide-react'
import { AvatarStack } from '@/components/bot'
import { Composer, MessageList } from '@/components/chat'
import { ChatDropZone } from '@/components/chat/images'
import { EmptyState, QueryView, ListSkeleton, Segmented } from '@/components/common'
import { TaskBoard, TaskBoardError, TaskBoardSkeleton } from '@/components/task'
import { NewTaskButton } from '@/components/task/new-task'
import { Button } from '@/components/ui/button'
import { useBots, useTeam, useMarkRead, useMessages, useProject, useSpaces, useTasks } from '@/lib/queries'
import type { Message } from '@/lib/types'
import { useUi } from '@/store/ui'

const chatFilters = [
  { value: 'all', label: '全部消息' },
  { value: 'dispatch', label: '派工' },
  { value: 'output', label: '命令输出' },
  { value: 'verify', label: '验收' },
] as const

const shortcuts = [
  { label: '询问进度', text: '请更新正在进行的任务进度和阻塞项', icon: Search },
  { label: '查看验收', text: '请汇总最近的验收结果和待处理项', icon: ListChecks },
  { label: '查看运行日志', text: '请发一下当前任务的运行日志', icon: Terminal },
  { label: '整理待办', text: '请整理当前待办，并标出需要我决定的任务', icon: MessageSquare },
]

export type ChatFilter = typeof chatFilters[number]['value']

function includesMessage(message: Message, filter: ChatFilter, verifiers: ReadonlySet<string>) {
  if (filter === 'dispatch') return message.kind === 'dispatch'
  if (filter === 'output') return message.kind === 'text' && message.text.includes('\n```')
  if (filter === 'verify') return message.kind === 'result' && message.author.startsWith('bot:') && verifiers.has(message.author.slice(4))
  return true
}

export default function GroupPage() {
  const { pid } = useParams({ from: '/p/$pid/group' })
  const search = useSearch({ from: '/p/$pid/group' })
  const navigate = useNavigate({ from: '/p/$pid/group' })
  const project = useProject(pid)
  const bots = useTeam(pid)
  const onRecord = useBots(pid)
  const tasks = useTasks(pid)
  const spaces = useSpaces()
  const tab = search.tab ?? 'chat'
  const filter = search.messages ?? 'all'
  const conversationId = `group:${pid}`
  const timeline = useMessages(conversationId, tab === 'chat')
  const openMembers = useUi((s) => s.openMembers)
  const openNavigation = useUi((s) => s.setWorkspaceNav)
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)
  const setDraft = useUi((s) => s.setDraft)
  const markRead = useMarkRead()
  const lastId = tab === 'chat' ? timeline.data?.findLast((m) => !(m.kind === 'text' && m.localStatus))?.id : undefined
  useEffect(() => {
    if (lastId) markRead.mutate(conversationId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId, conversationId])
  useEffect(() => {
    if (search.theme) setTheme(search.theme)
  }, [search.theme, setTheme])

  const isDark = theme === 'dark' || (theme === 'system' && (document.documentElement.dataset.theme === 'dark' ||
    (document.documentElement.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)))
  const switchTheme = () => {
    const next = isDark ? 'light' : 'dark'
    setTheme(next)
    if (search.theme) void navigate({ search: (old) => ({ ...old, theme: next }), replace: true })
  }
  const goTask = (tid: string) => navigate({ to: '/p/$pid/task/$tid', params: { pid, tid } })
  const verifiers = new Set(onRecord.data?.filter((b) => b.role === 'verify').map((b) => b.id))
  const fullSpaces = spaces.data?.filter((space) => space.state === 'online' && space.projects.includes(pid) && space.slots > 0 && space.slotsUsed >= space.slots)
  const name = project.data?.name ?? '项目'
  const newTask = bots.data && <NewTaskButton projectId={pid} bots={bots.data} />
  const composerId = `composer-${pid}`

  const renderBoard = (list: NonNullable<typeof tasks.data>) => (
    <TaskBoard projectId={pid} tasks={list} bots={onRecord.data ?? []} headerAction={newTask}
      lane={search.lane}
      emptyAction={!list.length && <Button size="touch" variant="outline" render={<Link to="/p/$pid/pm" params={{ pid }} />}>联系 PM</Button>}
      onLaneChange={(lane) => void navigate({ search: (old) => ({ ...old, lane }) })}
      notice={fullSpaces?.map((space) => (
        <div key={space.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-[13px]">
          <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1"><strong className="font-medium text-warning">{space.name} 的运行名额已满</strong><span className="ms-2 text-muted-foreground tabular-nums">{space.slotsUsed}/{space.slots} 已占用，新运行将在有空位后开始</span></span>
          <Button variant="ghost" size="touch" render={<Link to="/spaces" />}>查看运行空间</Button>
        </div>
      ))}
    />
  )

  return (
    <div className="flex h-dvh min-w-0 flex-col" data-testid="project-workspace">
      <div className="sticky top-0 z-20 shrink-0 bg-background">
        <header className="flex h-16 min-w-0 items-center justify-between gap-2 border-b px-(--workspace-gutter)" data-testid="workspace-topbar">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Button variant="ghost" size="icon-touch" aria-label="打开工作区导航" className="-ms-2 shrink-0 lg:hidden" onClick={() => openNavigation(true)}><Menu /></Button>
            <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground sm:grid"><GitBranch className="size-4" aria-hidden /></span>
            <div className="min-w-0">
              <h1 className="truncate text-[17px] leading-tight font-semibold">{name}</h1>
              {project.data && <p className="truncate text-xs text-muted-foreground">{project.data.targetBranch}</p>}
            </div>
          </div>
          <div className="flex shrink-0 items-center sm:gap-1.5">
            {bots.data && (
              <Button variant="ghost" size="touch" className="hidden md:inline-flex" aria-label="查看项目成员" onClick={() => openMembers(pid)}>
                <AvatarStack bots={bots.data} size={20} max={4} /> <span className="text-xs text-muted-foreground tabular-nums">{bots.data.length} 位成员</span>
              </Button>
            )}
            <Button variant="ghost" size="icon-touch" className="hidden sm:inline-flex" aria-label="项目知识" render={<Link to="/p/$pid/knowledge" params={{ pid }} />}><BookOpen /></Button>
            <Button variant="ghost" size="icon-touch" aria-label={isDark ? '切换浅色模式' : '切换暗色模式'} onClick={switchTheme}>{isDark ? <Sun /> : <Moon />}</Button>
            <Button variant="ghost" size="icon-touch" className="-me-2 sm:me-0" aria-label="项目设置" render={<Link to="/p/$pid/settings" params={{ pid }} />}><Settings2 /></Button>
          </div>
        </header>
        <div className="flex min-h-14 items-center border-b px-(--workspace-gutter)">
          <Segmented as="tabs" label="项目视图" value={tab} onChange={(value) => void navigate({ search: (old) => ({ ...old, tab: value === 'board' ? 'board' : undefined, nav: undefined }) })} options={[
            { value: 'board', label: '任务看板' },
            { value: 'chat', label: '群聊' },
          ]} />
        </div>
      </div>

      {tab === 'board' ? (
        <div role="tabpanel" aria-label="任务看板" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <QueryView
            query={tasks}
            loading={<TaskBoardSkeleton headerAction={newTask} />}
            error={(retry) => <TaskBoardError onRetry={retry} headerAction={newTask} />}
            empty={renderBoard([])}
          >
            {renderBoard}
          </QueryView>
        </div>
      ) : (
        <ChatDropZone key={pid} conversationId={conversationId} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div role="tabpanel" aria-label="群聊" className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="shrink-0 border-b px-(--workspace-gutter) py-2">
              <div role="group" aria-label="筛选群聊消息" className="mx-auto flex max-w-4xl flex-wrap gap-1.5">
                {chatFilters.map(({ value, label }) => (
                  <Button key={value} size="touch" variant={filter === value ? 'secondary' : 'ghost'} className="rounded-full" aria-pressed={filter === value} onClick={() => void navigate({ search: (old) => ({ ...old, messages: value === 'all' ? undefined : value }) })}>{label}</Button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-4xl">
                <QueryView query={timeline} loading={<ListSkeleton rows={4} />} empty={<EmptyState title="暂无消息" detail="发一条消息开始讨论" />}>
                  {(list) => {
                    const visible = list.filter((message) => includesMessage(message, filter, verifiers))
                    return visible.length ? <MessageList key={filter} autoScroll={filter === 'all'} messages={visible} projectId={pid} onTaskClick={goTask} jumpOffset="bottom-3" /> :
                      <EmptyState title="暂无消息" detail={filter === 'all' ? '发一条消息开始讨论' : '这个筛选下还没有消息'} />
                  }}
                </QueryView>
              </div>
            </div>
          </div>
          <Composer id={composerId} conversationId={conversationId} placeholder="说点什么，默认发给 PM" bots={bots.data} className="workspace-composer shrink-0" top={
            <div className="border-t px-(--workspace-gutter) pt-2">
              <div role="group" aria-label="快捷消息" className="mx-auto flex max-w-4xl flex-wrap gap-1.5">
                {shortcuts.map(({ label, text, icon: Icon }) => (
                  <Button key={label} size="touch" variant="outline" className="rounded-full text-[13px]" onClick={() => {
                    setDraft(conversationId, text)
                    document.getElementById(composerId)?.focus({ preventScroll: true })
                  }}><Icon className="size-3.5" />{label}</Button>
                ))}
              </div>
            </div>
          } />
        </ChatDropZone>
      )}
    </div>
  )
}
