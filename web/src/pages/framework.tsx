import { useLayoutEffect, useState, type FormEvent } from 'react'
import { ClipboardList, MessageSquare } from 'lucide-react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { FrameworkBoard } from '@/components/framework/board'
import { FrameworkChat } from '@/components/framework/chat'
import { FrameworkHeader, FrameworkSidebar } from '@/components/framework/shell'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { frameworkProjects, frameworkTasks, retryOutput, type FrameworkTask, type Lane } from '@/mock/framework'
import { applyTheme, useUi } from '@/store/ui'
import './framework.css'

const panelTitles = {
  create: '新建任务',
  trace: '查看 Trace',
  'chat-trace': 'T-49 · Trace 日志',
  inbox: '公共收件箱',
  archive: '最近完成的任务',
  members: '项目组成员',
  settings: '用户与外观设置',
  projects: '项目列表',
  sorting: '看板排序规则',
  prompt: '调整 Prompt',
  environment: '运行环境',
}

type Panel = keyof typeof panelTitles

export default function FrameworkPage() {
  const search = useSearch({ from: '/t-59' })
  const navigate = useNavigate({ from: '/t-59' })
  const [projectId, setProjectId] = useState('research')
  const [hideSidebar, setHideSidebar] = useState(false)
  const [tasksByProject, setTasksByProject] = useState<Record<string, FrameworkTask[]>>({ research: frameworkTasks })
  const [panel, setPanel] = useState<Panel>()
  const [panelTrigger, setPanelTrigger] = useState<HTMLElement | null>(null)
  const [traceTask, setTraceTask] = useState<FrameworkTask>()
  const [taskTitle, setTaskTitle] = useState('')
  const [prompt, setPrompt] = useState('排查队列状态冲突，修复跳过设计的断言，并重新运行队列测试。')
  const project = frameworkProjects.find((item) => item.id === projectId) ?? frameworkProjects[0]
  const tasks = tasksByProject[project.id] ?? []
  const light = search.theme === 'light'
  const tab = search.tab ?? 'board'
  const setSearch = (patch: Partial<typeof search>, replace = false) => void navigate({ search: (current) => ({ ...current, ...patch }), replace, resetScroll: false })

  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.add('theme-switching')
    root.dataset.frameworkPreview = ''
    applyTheme(light ? 'light' : 'dark')
    void getComputedStyle(document.body).color
    root.classList.remove('theme-switching')
  }, [light])

  useLayoutEffect(() => () => {
    delete document.documentElement.dataset.frameworkPreview
    applyTheme(useUi.getState().theme)
  }, [])

  function openPanel(next: Panel) {
    setPanelTrigger(document.activeElement instanceof HTMLElement ? document.activeElement : null)
    setPanel(next)
  }

  function toggleTheme() {
    setSearch({ theme: light ? undefined : 'light' }, true)
  }

  function pickProject(id: string, pm?: boolean) {
    setProjectId(id)
    setSearch({ nav: undefined, tab: pm ? 'chat' : search.tab, thread: pm && id === 'research' ? 'T-49' : undefined }, true)
  }

  function updateTasks(update: (current: FrameworkTask[]) => FrameworkTask[]) {
    setTasksByProject((current) => ({ ...current, [project.id]: update(current[project.id] ?? []) }))
  }

  function addTask(event: FormEvent) {
    event.preventDefault()
    const title = taskTitle.trim()
    if (!title) return
    updateTasks((current) => [...current, { id: `T-${Math.max(50, ...current.map((task) => Number(task.id.slice(2)))) + 1}`, title, lane: 'todo' }])
    setTaskTitle('')
    setPanel(undefined)
    setSearch({ filter: undefined, q: undefined }, true)
  }

  function focusFilter(searchField: boolean) {
    const selector = searchField && tab === 'board' ? '#framework-board-search' : '[data-slot="tabs-content"]:not([hidden]) #framework-filters [tabindex="0"]'
    document.querySelector<HTMLElement>(selector)?.focus()
  }

  const sidebarProps = {
    active: project.id,
    onSelect: pickProject,
    onInbox: () => { openPanel('inbox'); if (search.nav) setSearch({ nav: undefined }, true) },
    onSettings: () => { openPanel('settings'); if (search.nav) setSearch({ nav: undefined }, true) },
    onAdd: () => { openPanel('projects'); if (search.nav) setSearch({ nav: undefined }, true) },
    onToggle: () => setHideSidebar(true),
  }

  return (
    <div className="framework-app" data-sidebar-hidden={hideSidebar || undefined}>
      <div className="framework-desktop-nav"><FrameworkSidebar {...sidebarProps} /></div>
      <main className="framework-main">
        <FrameworkHeader project={project}
          sidebar={<FrameworkSidebar {...sidebarProps} inSheet onToggle={() => setSearch({ nav: undefined }, true)} />}
          mobileOpen={search.nav === 'open'} setMobileOpen={(open) => setSearch({ nav: open ? 'open' : undefined }, true)}
          showNavButton={hideSidebar} openNav={() => setHideSidebar(false)}
          light={light} toggleTheme={toggleTheme}
          onSearch={() => focusFilter(true)} onFilters={() => focusFilter(false)}
          onMembers={() => openPanel('members')} onInbox={() => openPanel('inbox')}
        />
        <Tabs value={tab} className="framework-workspace" onValueChange={(next) => setSearch({ tab: next === 'chat' ? 'chat' : undefined })}>
          <div className="framework-tabbar">
            <TabsList variant="line" aria-label="项目组视图">
              <TabsTrigger value="chat"><MessageSquare data-icon="inline-start" /> 群聊</TabsTrigger>
              <TabsTrigger value="board"><ClipboardList data-icon="inline-start" /> 任务看板 ({tasks.length + Number(project.id === 'research')})</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="board" className="framework-panel" keepMounted>
            <FrameworkBoard tasks={tasks} filter={search.filter ?? 'all'} query={search.q ?? ''}
              onFilter={(filter) => setSearch({ filter: filter === 'all' ? undefined : filter })}
              onQuery={(q) => setSearch({ q: q || undefined }, true)}
              onCreate={() => openPanel('create')}
              onTrace={(task) => { setTraceTask(task); openPanel('trace') }}
              onRetry={(task) => updateTasks((current) => current.map((item) => item.id === task.id ? { ...item, intervention: false, limit: (item.limit ?? 0) + 2 } : item))}
              onArchive={() => openPanel('archive')} onSettings={() => openPanel('sorting')}
              onMove={(from, to) => updateTasks((current) => moveFrameworkTask(current, from, to))}
            />
          </TabsContent>
          <TabsContent value="chat" className="framework-panel" keepMounted>
            <FrameworkChat project={project} thread={search.thread ?? 'all'} onThread={(thread) => setSearch({ thread: thread === 'all' ? undefined : thread })} openPanel={openPanel} />
          </TabsContent>
        </Tabs>
      </main>
      <Dialog open={Boolean(panel)} onOpenChange={(open) => { if (!open) setPanel(undefined) }}>
        <DialogContent className="framework-dialog" showCloseButton={false} finalFocus={() => panelTrigger?.isConnected ? panelTrigger : document.querySelector<HTMLElement>('.framework-mobile-trigger')}>
          {panel && <>
            <DialogTitle>{panelTitles[panel]}</DialogTitle>
            {panel === 'create' && <form className="framework-dialog-form" onSubmit={addTask}>
              <label htmlFor="framework-task-title">任务标题</label>
              <Input id="framework-task-title" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} required />
              <div><Button type="button" variant="ghost" onClick={() => setPanel(undefined)}>取消</Button><Button type="submit" disabled={!taskTitle.trim()}>新建任务</Button></div>
            </form>}
            {panel === 'trace' && traceTask && <><DialogDescription>{traceTask.id} · {traceTask.title}</DialogDescription><pre className="framework-code"><code>{traceTask.command}{'\n'}已完成 3/4 个运行步骤</code></pre></>}
            {panel === 'chat-trace' && <pre className="framework-code"><code>{retryOutput}</code></pre>}
            {panel === 'inbox' && <><DialogDescription>跨项目待办、验收、异常通知 · 8 项待处理</DialogDescription><ul className="framework-dialog-list"><li>T-20 · 已达运行上限，等待处理</li><li>T-49 · 队列测试失败，等待修复</li><li>移动端 · 需求拆解等待验收</li></ul></>}
            {panel === 'archive' && <DialogDescription>{project.id === 'research' ? 'T-50 · 写入任务规则模板 · 已合并' : '暂无已完成任务'}</DialogDescription>}
            {panel === 'members' && <ul className="framework-dialog-list"><li>Alex · 编排管理员</li><li>PM Bot · 项目管理</li><li>Codex Bot · 开发</li><li>QA Bot · 验收</li><li>DevOps Bot · 发布</li></ul>}
            {panel === 'settings' && <><DialogDescription>Alex · 当前使用{light ? '浅色' : '暗色'}模式</DialogDescription><Button variant="outline" onClick={toggleTheme}>切换到{light ? '暗色' : '浅色'}模式</Button></>}
            {panel === 'projects' && <div className="framework-dialog-list">{frameworkProjects.map((item) => <Button key={item.id} variant="ghost" onClick={() => { pickProject(item.id); setPanel(undefined) }}>{item.name}</Button>)}</div>}
            {panel === 'sorting' && <DialogDescription>待办和设计列可在同一列内排序。进行中和合并列由任务状态管理</DialogDescription>}
            {panel === 'prompt' && <div className="framework-dialog-form"><label htmlFor="framework-prompt">修复指令</label><Textarea id="framework-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} /></div>}
            {panel === 'environment' && <DialogDescription>Codex Bot · 开发空间 · dev 分支 · Go 队列测试</DialogDescription>}
            {panel !== 'create' && <div className="flex justify-end"><Button variant="outline" onClick={() => setPanel(undefined)}>关闭</Button></div>}
          </>}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function moveFrameworkTask(tasks: FrameworkTask[], from: string, to: string): FrameworkTask[] {
  const source = tasks.findIndex((task) => task.id === from)
  const destination = tasks.findIndex((task) => task.id === to)
  if (source < 0 || destination < 0 || source === destination) return tasks
  const lane: Lane = tasks[source].lane
  if (lane !== tasks[destination].lane || (lane !== 'todo' && lane !== 'design')) return tasks
  const next = [...tasks]
  const [task] = next.splice(source, 1)
  next.splice(destination, 0, task)
  return next
}
