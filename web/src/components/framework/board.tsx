import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownUp, Check, ChevronDown, ChevronUp, CircleCheck, CircleDot, Diamond, EyeOff, GitMerge, GripVertical, Inbox, ListTodo, LockKeyhole, PenTool, Plus, SlidersHorizontal, TriangleAlert, Zap } from 'lucide-react'
import { Pill } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { FrameworkTask } from '@/mock/framework'
import { SearchBox } from './shell'

export function FrameworkFilters({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return <ToggleGroup id="framework-filters" className="framework-filters" value={[value]} onValueChange={(next) => next[0] && onChange(next[0])} variant="outline" aria-label={label}>{children}</ToggleGroup>
}

const boardFilters = [
  { id: 'all', label: '全部', icon: null, match: (_task: FrameworkTask) => true },
  { id: 'intervention', label: '需人工介入', icon: TriangleAlert, match: (task: FrameworkTask) => Boolean(task.intervention) },
  { id: 'running', label: '运行中', icon: Zap, match: (task: FrameworkTask) => task.lane === 'running' },
  { id: 'merged', label: '已合并', icon: Check, match: (task: FrameworkTask) => task.lane === 'merge' },
]

const lanes = [
  { id: 'todo', name: '待办', icon: ListTodo, sortable: true, empty: '暂无待办任务', detail: '新建任务后，可在这里安排顺序' },
  { id: 'design', name: '设计', icon: PenTool, sortable: true, empty: '设计中暂无任务', detail: '设计中和等待审批设计的任务会显示在这里' },
  { id: 'running', name: '进行中', icon: CircleDot, sortable: false, empty: '暂无进行中任务', detail: '正在开发和验收的任务会显示在这里' },
  { id: 'merge', name: '合并', icon: GitMerge, sortable: false, empty: '暂无待合并任务', detail: '通过验收、等待合并的变更会显示在这里' },
] as const

interface BoardProps {
  tasks: FrameworkTask[]
  filter: string
  query: string
  onFilter: (filter: string) => void
  onQuery: (query: string) => void
  onCreate: () => void
  onTrace: (task: FrameworkTask) => void
  onRetry: (task: FrameworkTask) => void
  onArchive: () => void
  onSettings: () => void
  onMove: (from: string, to: string) => void
}

export function FrameworkBoard({ tasks, filter, query, onFilter, onQuery, onCreate, onTrace, onRetry, onArchive, onSettings, onMove }: BoardProps) {
  const [dragged, setDragged] = useState<string>()
  const [target, setTarget] = useState<string>()
  const [keyboardTask, setKeyboardTask] = useState<string>()
  const boardScroll = useRef<HTMLDivElement>(null)
  const commitMove = useRef(onMove)

  useEffect(() => { commitMove.current = onMove }, [onMove])

  useEffect(() => {
    const board = boardScroll.current
    if (!board) return

    let gesture: { task: string; lane: string; finger: number; x: number; y: number; timer: number; lifted: boolean } | undefined

    function stop(event?: TouchEvent) {
      if (!gesture) return
      const touch = event && [...event.changedTouches].find(({ identifier }) => identifier === gesture?.finger)
      if (gesture.lifted && touch && event?.type === 'touchend') {
        const target = cardAt(touch)
        if (target) commitMove.current(gesture.task, target)
      }
      window.clearTimeout(gesture.timer)
      gesture = undefined
      setDragged(undefined)
      setTarget(undefined)
    }

    function cardAt(touch: Touch) {
      const card = document.elementFromPoint(touch.clientX, touch.clientY)?.closest<HTMLElement>('[data-task-key]')
      return card?.closest('[data-lane]')?.getAttribute('data-lane') === gesture?.lane ? card?.dataset.taskKey : undefined
    }

    function start(event: TouchEvent) {
      if (gesture || event.touches.length !== 1) return
      const handle = (event.target as Element).closest('[data-sort-handle]')
      const task = handle?.closest<HTMLElement>('[data-task-key]')?.dataset.taskKey
      const lane = handle?.closest<HTMLElement>('[data-lane]')?.dataset.lane
      if (!task || !lane) return
      const touch = event.changedTouches[0]
      gesture = { task, lane, finger: touch.identifier, x: touch.clientX, y: touch.clientY, lifted: false, timer: window.setTimeout(() => {
        if (!gesture) return
        gesture.lifted = true
        setDragged(task)
      }, 350) }
    }

    function move(event: TouchEvent) {
      if (!gesture) return
      const touch = [...event.changedTouches].find(({ identifier }) => identifier === gesture?.finger)
      if (!touch) return
      if (!gesture.lifted) {
        if (Math.hypot(touch.clientX - gesture.x, touch.clientY - gesture.y) > 8) stop()
        return
      }
      if (event.cancelable) event.preventDefault()
      const edge = board?.getBoundingClientRect()
      if (board && edge) {
        if (touch.clientY < edge.top + 32) board.scrollTop -= 12
        if (touch.clientY > edge.bottom - 32) board.scrollTop += 12
      }
      setTarget(cardAt(touch))
    }

    board.addEventListener('touchstart', start, { passive: true })
    board.addEventListener('touchmove', move, { passive: false })
    board.addEventListener('touchend', stop)
    board.addEventListener('touchcancel', stop)
    return () => {
      if (gesture) window.clearTimeout(gesture.timer)
      board.removeEventListener('touchstart', start)
      board.removeEventListener('touchmove', move)
      board.removeEventListener('touchend', stop)
      board.removeEventListener('touchcancel', stop)
    }
  }, [])

  const activeFilter = boardFilters.find((item) => item.id === filter) ?? boardFilters[0]
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const matches = tasks.filter((task) => activeFilter.match(task) && `${task.id} ${task.title} PM Bot Codex 中优先级 中难度`.toLocaleLowerCase().includes(normalizedQuery))
  return (
    <>
      <div className="framework-toolbar framework-board-toolbar">
        <FrameworkFilters label="按任务状态筛选" value={activeFilter.id} onChange={onFilter}>
          {boardFilters.map(({ id, icon: Icon, label, match }) => (
            <ToggleGroupItem key={id} value={id} data-filter={id}>{Icon && <Icon data-icon="inline-start" />} {label} ({tasks.filter(match).length})</ToggleGroupItem>
          ))}
        </FrameworkFilters>
        <div className="framework-board-actions">
          <SearchBox id="framework-board-search" label="筛选任务、负责人或标签" value={query} onChange={onQuery} />
          <Button className="framework-create" onClick={onCreate}><Plus data-icon="inline-start" /> 新建任务</Button>
          <div className="framework-board-utility">
            <Button size="icon" variant="outline" aria-label="查看看板排序规则" onClick={onSettings}><SlidersHorizontal /></Button>
            <Button variant="outline" onClick={onArchive}><EyeOff data-icon="inline-start" /> 已完成 (40) <ChevronDown data-icon="inline-end" /></Button>
          </div>
        </div>
      </div>
      <div className="framework-board-scroll" ref={boardScroll}>
        <div className="framework-columns">
          {lanes.map(({ id, name, icon: Icon, sortable, empty, detail }) => {
            const laneTasks = matches.filter((task) => task.lane === id)
            const canSort = sortable && laneTasks.length > 1
            const OrderIcon = sortable ? ArrowDownUp : LockKeyhole
            return (
              <section className="framework-column" key={id} data-lane={id} aria-label={name}>
                <header className="framework-column-header">
                  <h2><Icon aria-hidden /> {name} <span>{laneTasks.length}</span></h2>
                  <span className="framework-order"><OrderIcon aria-hidden /> {sortable ? '可排序' : '不可拖动'}</span>
                </header>
                {laneTasks.length > 0 ? (
                  <ul className="framework-task-list">
                    {laneTasks.map((task, index) => (
                      <li key={task.id} className="framework-task-card" data-state={task.intervention ? 'blocked' : task.lane} data-task-key={task.id} data-lifted={dragged === task.id || keyboardTask === task.id || undefined} data-drop-target={target === task.id || undefined}
                        onDragOver={canSort ? (event) => {
                          if (dragged !== task.id && laneTasks.some((item) => item.id === dragged)) {
                            event.preventDefault()
                            setTarget(task.id)
                          }
                        } : undefined}
                        onDrop={canSort ? (event) => {
                          event.preventDefault()
                          if (dragged) onMove(dragged, task.id)
                          setDragged(undefined)
                          setTarget(undefined)
                        } : undefined}
                      >
                        <TaskCard task={task} onTrace={() => onTrace(task)} onRetry={() => onRetry(task)} handle={canSort && (
                          <Button size="icon" variant="ghost" className="framework-grip" data-sort-handle draggable aria-label={`排序 ${task.id}，按空格提起，再用方向键移动`}
                            onDragStart={(event) => { event.dataTransfer.setData('text/plain', task.id); setDragged(task.id) }}
                            onDragEnd={() => { setDragged(undefined); setTarget(undefined) }}
                            onKeyDown={(event) => {
                              if (event.key === ' ') {
                                event.preventDefault()
                                if (keyboardTask === task.id) {
                                  if (target) onMove(task.id, target)
                                  setKeyboardTask(undefined)
                                  setTarget(undefined)
                                } else {
                                  setKeyboardTask(task.id)
                                  setTarget(task.id)
                                }
                                return
                              }
                              if (keyboardTask !== task.id) return
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                setKeyboardTask(undefined)
                                setTarget(undefined)
                                return
                              }
                              const offset = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
                              const targetIndex = laneTasks.findIndex((item) => item.id === target)
                              const next = offset && laneTasks[(targetIndex < 0 ? index : targetIndex) + offset]
                              if (next) { event.preventDefault(); setTarget(next.id) }
                            }}>
                            <GripVertical />
                          </Button>
                        )} />
                        {target === task.id && <span className="sr-only" role="status">放到第 {index + 1} 位</span>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="framework-lane-empty">
                    <Inbox aria-hidden />
                    <h3>{normalizedQuery || activeFilter.id !== 'all' ? '没有匹配的任务' : empty}</h3>
                    <p>{normalizedQuery || activeFilter.id !== 'all' ? '调整筛选条件后再查看' : detail}</p>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </>
  )
}

function TaskCard({ task, onTrace, onRetry, handle }: { task: FrameworkTask; onTrace: () => void; onRetry: () => void; handle: ReactNode }) {
  return <>
    <div className="framework-task-meta">
      <span>{task.id}</span>
      {handle}
      {task.lane === 'running' && <Pill tone="info"><Zap aria-hidden /> Codex Bot · 运行中 (2/3)</Pill>}
    </div>
    <h3>{task.title}</h3>
    {task.lane === 'running' ? (
      <>
        <p className="truncate" title={task.command}>{task.command}</p>
        <div className="framework-progress"><span>进行中</span><Progress value={task.progress ?? null} aria-label="当前运行进度" /><span>{task.progress}%</span></div>
      </>
    ) : (
      <>
        <p>PM Bot → Codex</p>
        {task.intervention && <p className="framework-task-warning"><TriangleAlert aria-hidden /> 已达 {task.limit} 次运行上限 · 需介入</p>}
        {!task.intervention && task.limit !== undefined && <p role="status">已增加 2 次运行机会</p>}
        {task.checks !== undefined && <p className="framework-task-check"><CircleCheck aria-hidden /> {task.checks}/{task.checks} 检查通过</p>}
      </>
    )}
    <div className="framework-tags">
      <Pill tone="neutral"><ChevronUp aria-hidden /> 中优先级</Pill>
      <Pill tone="neutral"><Diamond aria-hidden /> 中难度</Pill>
    </div>
    {task.intervention && <Button className="framework-task-action" variant="outline" onClick={onRetry}>再给 2 次机会</Button>}
    {task.lane === 'running' && <Button className="framework-task-action" variant="outline" onClick={onTrace}>查看 Trace</Button>}
  </>
}
