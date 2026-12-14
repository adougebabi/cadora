import { collectLimitedEngineImpacts } from '@/lib/engine-impact'
import { BotSlots } from '@/components/space/bot-slots'
import { projectRuns, useSlotSnapshot } from '@/lib/slots'
import { BoardEngineLimitNotice } from '@/components/engine-limit'
import { MemberAvatar } from '@/components/bot/avatar'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  AlertTriangle,
  ChevronRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleX,
  CircleCheck,
  Clock,
  Diamond,
  ClipboardCheck,
  ListFilter,
  Plus,
  GitBranch,
  CheckCircle2,
  GitMerge,
  GripVertical,
  Inbox,
  Zap,
  Search,
  Tag,
  ListOrdered,
  ListTree,
  Lock,
  PenTool,
  Pin,
  PlayCircle,
  Repeat,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Pill, TaskStateBadge, TimeAgo } from '@/components/common'
import { distinctLabels, labelKey } from '@/lib/labels'
import { getTaskPushInfo } from '@/lib/push-status'
import { taskKindLabel } from '@/lib/task-kind'
import { ParentTaskLink } from './parent-link'
import { CardLabels } from './labels'
import { checkTone } from '@/lib/status'
import {
  BOARD_LANES,
  blockedReason,
  displayState,
  isBlockedSubtask,
  needsIntervention,
  hasLaneProblem,
  isRunningTask,
  computeDropSlotIndex,
  computeMovePayload,
  laneOf,
  laneCards,
  normalizePriority,
  normalizeSize,
  cardQueueText,
  subtaskProgress,
  boardCards,
  parentSummary,
  type ParentSummary,
  subtasksByParent,
  type BoardLaneKey,
} from '@/lib/queue'
import {
  EMPTY_BOARD_COUNTS,
  computeBoardCounts,
  groupTasksByLane,
  statusFilterCount,
  type BoardCounts,
  type BoardStatusFilterKey,
} from '@/lib/board-counts'
import {
  DEFAULT_BOARD_LANE_VISIBILITY,
  TOGGLEABLE_LANES,
  hasHiddenLaneReminder,
  loadBoardLaneVisibility,
  saveBoardLaneVisibility,
  toggleBoardLane,
  visibleBoardLanes,
  type BoardLaneVisibility,
  type ToggleableLaneKey,
} from '@/lib/board-lanes'
import {
  buildBoardSearchState,
  findBestMobileTab,
  findSearchScrollTarget,
} from '@/lib/board-search'
import { useIsDesktop } from '@/lib/use-desktop'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { TaskChip } from '@/components/chat/thinking'
import { MentionChip } from '@/components/chat/references'
import { TraceButton } from './trace'
import { shortWaitReason } from '@/lib/wait-reason'
import { useSpaces, useMoveTask, useTaskAction } from '@/lib/queries'
import type { Bot, Criterion, Task } from '@/lib/types'

const LANE_META: Record<BoardLaneKey, { icon: LucideIcon; iconClass: string; skeletonCount: number }> = {
  todo: { icon: ListOrdered, iconClass: 'text-warning', skeletonCount: 3 },
  design: { icon: PenTool, iconClass: 'text-info', skeletonCount: 1 },
  doing: { icon: PlayCircle, iconClass: 'text-info', skeletonCount: 2 },
  verify: { icon: ClipboardCheck, iconClass: 'text-info', skeletonCount: 1 },
  merge: { icon: GitMerge, iconClass: 'text-muted-foreground', skeletonCount: 2 },
  canceled: { icon: CircleX, iconClass: 'text-muted-foreground', skeletonCount: 1 },
  done: { icon: CheckCircle2, iconClass: 'text-success', skeletonCount: 1 },
}

const defaultLanes = visibleBoardLanes(DEFAULT_BOARD_LANE_VISIBILITY)
const BOARD_ROW_BASE = 'flex flex-1 items-start gap-2.5 overflow-x-auto overscroll-x-contain snap-x snap-mandatory scroll-px-3 p-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden @min-[36rem]:grid @min-[36rem]:snap-none @min-[36rem]:items-stretch @min-[36rem]:grid-cols-2'
const BOARD_ROW_BY_COUNT: Record<number, string> = {
  2: `${BOARD_ROW_BASE} @min-[36rem]:overflow-x-visible @min-[56rem]:grid-cols-2`,
  3: `${BOARD_ROW_BASE} @min-[36rem]:overflow-x-visible @min-[56rem]:grid-cols-3`,
  4: `${BOARD_ROW_BASE} @min-[36rem]:overflow-x-visible @min-[56rem]:grid-cols-4`,
  5: `${BOARD_ROW_BASE} @min-[56rem]:grid-cols-[repeat(5,minmax(12rem,1fr))]`,
  7: `${BOARD_ROW_BASE} @min-[56rem]:grid-cols-[repeat(7,minmax(12rem,1fr))]`,
  6: `${BOARD_ROW_BASE} @min-[56rem]:grid-cols-[repeat(6,minmax(12rem,1fr))]`,
}
const BOARD_ROW = cn(BOARD_ROW_BY_COUNT[defaultLanes.length], 'max-[769px]:[&>section:not(:first-child)]:hidden')
const BOARD_LANE = 'flex w-full min-w-0 shrink-0 snap-start snap-always flex-col gap-1.5 rounded-lg border bg-muted/50 p-2 dark:bg-card/80 @min-[36rem]:w-auto'
const BOARD_WRAP = '@container flex min-h-full w-full flex-col'

const TOUCH_HOLD_MS = 350
const TOUCH_CANCEL_DIST = 8
const POINTER_START_DIST = 4

interface Point {
  clientX: number
  clientY: number
}

interface PendingDrag {
  kind: 'pointer' | 'touch'
  laneKey: BoardLaneKey
  taskId: string
  handle: HTMLButtonElement
  point: Point
  id: number
  timer?: number
}

interface ActiveDrag {
  kind: 'pointer' | 'touch' | 'keyboard'
  laneKey: BoardLaneKey
  taskId: string
  taskTitle: string
  handle: HTMLButtonElement
  centers: number[]
  count: number
  originalIndex: number
  targetIndex: number
  valid: boolean
  slotHeight: number
  ghostWidth: number
  id?: number
  point?: Point
  frame?: number
}

interface DragViewState {
  laneKey: BoardLaneKey
  taskId: string
  taskTitle: string
  kind: 'pointer' | 'touch' | 'keyboard'
  targetIndex: number
  valid: boolean
  slotHeight: number
  ghostWidth: number
}

function pointDistance(a: Point, b: Point) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

function findTouch(touches: TouchList, id: number): Touch | undefined {
  for (let i = 0; i < touches.length; i += 1) {
    if (touches[i].identifier === id) return touches[i]
  }
  return undefined
}

function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement ?? null
  while (cur && cur !== document.documentElement) {
    const style = getComputedStyle(cur)
    if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight) {
      return cur
    }
    cur = cur.parentElement
  }
  return null
}

function scrollMatchIntoViewIfNeeded(el: HTMLElement, boardEl: HTMLElement | null) {
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return
  const scroller = findScrollContainer(el)
  const vRect = scroller
    ? scroller.getBoundingClientRect()
    : { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
  const stickyEl = boardEl?.querySelector<HTMLElement>('[data-lane-switcher]')
  const stickyBottom = stickyEl ? stickyEl.getBoundingClientRect().bottom : 0
  const topBound = Math.max(vRect.top, stickyBottom) + 8
  const bottomBound = vRect.bottom - 8
  const hScroller = boardEl?.querySelector<HTMLElement>('[data-testid="kanban-board"]')
  const hRect = hScroller ? hScroller.getBoundingClientRect() : vRect
  const visibleV = rect.top >= topBound && rect.bottom <= bottomBound
  const visibleH = rect.left >= hRect.left && rect.right <= hRect.right
  if (!visibleV || !visibleH) {
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
}

export function TaskLevels({ task }: { task: Task }) {
  const { t } = useTranslation()
  const priority = normalizePriority(task.priority)
  const size = normalizeSize(task.size)
  return (
    <span className="flex flex-wrap items-center gap-1" aria-label={t('board.tagsAria')}>
      <Pill data-tag="priority" data-priority={priority} tone={priority === 'high' ? 'warning' : 'neutral'} icon={ChevronUp} className="h-auto py-0.5">
        {t(`board.priority.${priority}`)}
      </Pill>
      <Pill data-tag="difficulty" data-size={size} tone="neutral" icon={Diamond} className="h-auto py-0.5">
        {t(`board.difficulty.${size}`)}
      </Pill>
    </span>
  )
}

export function ParentStatus({ summary }: { summary: ParentSummary }) {
  const { t } = useTranslation()
  const { status } = summary
  return (
    <Pill data-parent-status={status} tone={status === 'blocked' ? 'warning' : status === 'done' ? 'success' : 'info'}>
      {t(`parentSummary.${status}`)}
    </Pill>
  )
}

function ParentLevels({ summary }: { summary: ParentSummary }) {
  const { t } = useTranslation()
  const { highest, counts } = summary
  return (
    <span data-parent-levels className="flex flex-wrap gap-x-2 gap-y-1 text-[13px] text-muted-foreground tabular-nums">
      {highest ? (
        <>
          <span>{t('parentSummary.priority', { level: t(`parentSummary.level.${highest}`) })}</span>
          <span>{t('parentSummary.difficulty', counts)}</span>
        </>
      ) : t('parentSummary.empty')}
    </span>
  )
}

/** A task number on a card as the T-105 TaskChip (T-191 C6): tap opens the task, hover shows its latest state. */
function CardTaskChip({ task, bot }: { task: Task; bot?: Bot }) {
  const navigate = useNavigate()
  return (
    <span className="inline-flex shrink-0 [&>[data-task-chip]]:mx-0 [&>[data-task-chip]]:translate-y-0">
      <TaskChip id={task.id} task={task} bot={bot} onClick={() => void navigate({ to: '/p/$pid/task/$tid', params: { pid: task.projectId, tid: task.id } })} />
    </span>
  )
}

/** A bot on a card as a chip (T-105 MentionChip, pill form); an unknown id stays a muted id, never a raw @name. */
function CardBotChip({ bot, id, completed }: { completed?: boolean; bot?: Bot; id?: string }) {
  const { t } = useTranslation()
  if (bot) return <MentionChip bot={bot} completed={completed} pill />
  return <span className="text-xs text-muted-foreground">{id || t('subtask.unassigned')}</span>
}

function BlockedSubtasks({ subtasks, bots, className }: { subtasks: Task[]; bots: Bot[]; className?: string }) {
  const { t } = useTranslation()
  const blocked = subtasks.filter(isBlockedSubtask)
  if (!blocked.length) return null
  return (
    <div data-blocked-subtasks className={cn('min-w-0 text-[13px] font-medium text-warning tabular-nums', className)}>
      {blocked.map((task, index) => {
        const bot = bots.find(b => b.id === task.botId)
        const reason = blockedReason(task) || t(`taskState.${displayState(task)}`)
        return (
          <div key={task.id} className="rounded-lg">
            {index === 0 && (
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="size-4" aria-hidden />
                {t('subtask.blocked', { count: blocked.length })}
              </span>
            )}
            <div className="flex min-h-11 items-center gap-1.5 px-1.5 py-1">
              <CardTaskChip task={task} bot={bot} />
              <CardBotChip bot={bot} id={task.botId} />
              <Link
                to="/p/$pid/task/$tid"
                params={{ pid: task.projectId, tid: task.id }}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-lg px-1 outline-none hover:bg-warning/10 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]" title={reason}>{reason}</span>
                <ChevronRight className="size-4 shrink-0" aria-hidden />
              </Link>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function TaskRow({
  task,
  bot,
  bots = [],
  subtasks,
  className,
  searchQuery,
  searchMatched,
  matchedSubtaskIds,
}: {
  task: Task
  bot?: Bot
  bots?: Bot[]
  subtasks?: Task[]
  className?: string
  searchQuery?: string
  searchMatched?: boolean
  matchedSubtaskIds?: ReadonlySet<string>
}) {
  const { t } = useTranslation()
  const summary = parentSummary(task, subtasks)
  const push = getTaskPushInfo(task)
  const titleLink = useRef<HTMLAnchorElement>(null)
  const detail = (
    <div
      onClick={event => {
        // Card clicks open the task; chips, links and selected text keep their own behaviour.
        const target = event.target
        if (!(target instanceof Element) || target.closest('button, a, [role="button"]') || window.getSelection()?.toString()) return
        titleLink.current?.click()
      }}
      className="block cursor-pointer rounded-2xl px-4 pt-3.5 pb-3 active:bg-accent"
    >
      <div className="flex items-center gap-2">
        <CardTaskChip task={task} bot={bot} />
        {task.kind !== 'dev' && <Pill tone="neutral">{taskKindLabel(task.kind)}</Pill>}
        <span className="flex-1" />
        <TimeAgo at={task.updatedAt} />
      </div>
      <p className="mt-1 line-clamp-2 text-[15px] font-medium">
        <Link
          ref={titleLink}
          to="/p/$pid/task/$tid"
          params={{ pid: task.projectId, tid: task.id }}
          className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {task.title}
        </Link>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {summary ? <ParentStatus summary={summary} /> : <TaskStateBadge state={displayState(task)} />}
        {summary && <ParentLevels summary={summary} />}
        {bot && (
          <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <CardBotChip bot={bot} completed={task.state === 'done'} /> {task.engineKey === 'api' ? task.instanceName ?? '未知实例' : bot.engine}
          </span>
        )}
        {push.branch && <BranchLabel branch={push.branch} title={t('task.branch')} />}
        {push.status === 'unpushed' && (
          <Pill data-push-status="unpushed" tone="warning" className="h-auto py-0.5">
            {t('task.push.unpushed')}
          </Pill>
        )}
        {task.targetBranch && task.targetBranch !== push.branch && <BranchLabel branch={task.targetBranch} title={t('task.targetBranch')} />}
        {task.reworkCount > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-warning">
            <Repeat className="size-3" />
            {t('task.rework', { count: task.reworkCount })}
          </span>
        )}
      </div>
      {task.parkedReason && !task.queueWait && (
        <p className="mt-2 flex items-start gap-1.5 text-[13px] text-warning">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{blockedReason(task)}</span>
        </p>
      )}
      {(task.queueRank || task.queueWait || task.waiting) && (
        <p className="mt-2 flex items-start gap-1.5 text-[13px] text-muted-foreground tabular-nums">
          <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{cardQueueText(task)}</span>
        </p>
      )}
    </div>
  )
  return (
    <div
      data-search-match={searchMatched ? 'true' : undefined}
      className={cn(
        'task-card rounded-2xl border bg-card transition-colors',
        searchMatched && 'border-primary/60 ring-1 ring-primary/35',
        className,
      )}
    >
      {subtasks && <BlockedSubtasks subtasks={subtasks} bots={bots} className="px-4 pt-3" />}
      {detail}
      {task.parentId && <div className="px-1.5 pb-1.5"><ParentTaskLink task={task} /></div>}
      {subtasks && subtasks.length > 0 && (
        <div className="px-4 pb-3">
          <SubtaskFold
            parent={task}
            subtasks={subtasks}
            bots={bots}
            searchQuery={searchQuery}
            matchedSubtaskIds={matchedSubtaskIds}
          />
        </div>
      )}
    </div>
  )
}

/**
 * Sub-task progress of a parent task (C-19): icon + 「子任务 已完成/总数」 + a thin meter. Once every
 * counted sub-task is done it switches to the success tone with a check and 「已全部完成」 (C4).
 * Read-only: no hover, no click of its own (C-12).
 */
export function SubtaskProgressLine({ subtasks, className }: { subtasks: readonly Task[]; className?: string }) {
  const { t } = useTranslation()
  const p = subtaskProgress(subtasks)
  const allDone = p.allDone
  if (allDone && !p.done) {
    return <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground"><ListTree className="size-4" aria-hidden />{p.total} 个子任务均已取消</span>
  }
  const Icon = allDone ? CircleCheck : ListTree
  return (
    <span
      data-subtask-progress={`${p.done}/${p.total}`}
      data-all-done={allDone ? 'true' : undefined}
      className={cn('flex min-w-0 items-center gap-1.5 text-[13px] tabular-nums', allDone ? 'text-success' : 'text-muted-foreground', className)}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="sr-only">{t('subtask.progressAria', { done: p.done, total: p.total })}</span>
      <span aria-hidden className="shrink-0">
        {t('subtask.progress', { done: p.done, total: p.total })}
      </span>
      {allDone && <span className="min-w-0 truncate font-medium">{t('subtask.allDone')}</span>}
      <span aria-hidden className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-muted-foreground/30">
        <span
          className={cn('block h-full rounded-full', allDone ? 'bg-success' : 'bg-primary')}
          style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }}
        />
      </span>
    </span>
  )
}

/**
 * Sub-tasks folded under a parent card on the board (C-19, C3): one disclosure button carrying the
 * progress, collapsed by default; open, it lists every sub-task with its state, each linking to its
 * own detail. The rows sit inside the card on its own surface (no inner card border, U-06).
 */
function SubtaskFold({
  progressTasks,
  parent,
  subtasks,
  bots = [],
  searchQuery = '',
  matchedSubtaskIds,
}: {
  parent: Task
  progressTasks?: Task[]
  subtasks: Task[]
  bots?: Bot[]
  searchQuery?: string
  matchedSubtaskIds?: ReadonlySet<string>
}) {
  const { t } = useTranslation()
  const storageKey = `cadora.subtasks:${parent.projectId}:${parent.id}`
  const [userOpen, setUserOpen] = useState(() => {
    try { return sessionStorage.getItem(storageKey) === 'open' } catch { return false }
  })
  const [searchOverride, setSearchOverride] = useState<{ query: string; open: boolean } | null>(null)
  const forceOpen = !!searchQuery && !!matchedSubtaskIds && matchedSubtaskIds.size > 0
  const open = forceOpen
    ? (searchOverride?.query === searchQuery ? searchOverride.open : true)
    : userOpen
  function toggle() {
    if (forceOpen) {
      setSearchOverride({ query: searchQuery, open: !open })
      return
    }
    const next = !userOpen
    setUserOpen(next)
    try {
      if (next) sessionStorage.setItem(storageKey, 'open')
      else sessionStorage.removeItem(storageKey)
    } catch { /* Keep the disclosure usable when storage is disabled. */ }
  }
  const listId = `subtasks-${parent.id}`
  return (
    <div className="-mx-1.5 grid gap-0.5">
      <button
        type="button"
        data-subtask-toggle
        aria-expanded={open}
        aria-controls={listId}
        onClick={toggle}
        className="board-btn flex w-full cursor-pointer items-center justify-between gap-2 rounded-[calc(var(--radius)-6px)] px-1.5 text-start select-none outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <SubtaskProgressLine subtasks={progressTasks ?? subtasks} />
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
          {open ? t('subtask.collapse') : t('subtask.expand')}
          <ChevronDown className={cn('size-4 transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
        </span>
      </button>
      <div className="board-fold" data-open={open ? 'true' : 'false'}>
        <div inert={!open}>
          <ul id={listId} data-subtask-list={parent.id} aria-label={t('subtask.listAria', { id: parent.id })} className="grid gap-2 px-1.5 pt-1.5 lg:gap-0.5 lg:pt-0.5">
            {subtasks.map(sub => {
              const blocked = isBlockedSubtask(sub)
              const canceled = sub.state === 'canceled'
              const matched = !!searchQuery && !!matchedSubtaskIds?.has(sub.id)
              const reason = canceled ? '' : blocked ? blockedReason(sub) || t(`taskState.${displayState(sub)}`) : cardQueueText(sub)
              return (
                <li
                  key={sub.id}
                  data-subtask-id={sub.id}
                  data-search-match={matched ? 'true' : undefined}
                  className={cn(
                    'min-w-0 rounded-md transition-colors',
                    matched ? 'bg-primary/12 ring-1 ring-inset ring-primary/45' : blocked && 'bg-warning/10',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1 overflow-hidden rounded-md ps-1.5 transition-colors hover:bg-muted">
                  <CardTaskChip task={sub} bot={bots.find(b => b.id === sub.botId)} />
                  <Link
                    to="/p/$pid/task/$tid"
                    params={{ pid: sub.projectId, tid: sub.id }}
                    className="board-btn flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1">
                      <span className={cn('min-w-0 truncate text-[13px]', sub.state === 'done' || sub.state === 'canceled' ? 'text-muted-foreground' : 'text-foreground')}>
                        {sub.title}
                      </span>
                      {sub.queueWait === 'dependency_error' ? <Pill tone="warning">依赖异常</Pill> : reason && (
                        <span className={cn('min-w-[min(40%,2.25em)] shrink-[999] truncate text-xs tabular-nums', blocked ? 'font-medium text-warning' : 'text-muted-foreground')}>
                          {reason}
                        </span>
                      )}
                    </span>
                    <TaskStateBadge state={displayState(sub)} className="shrink-0" />
                  </Link>
                  </div>
                  {sub.queueWait === 'dependency_error' && <p className="px-2 pb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{shortWaitReason(sub.waiting ?? '', { queueWait: 'dependency_error' })}</p>}
                  {canceled && sub.parkedReason?.trim() && (
                    <p className="px-2 pb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{blockedReason(sub)}</p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}

const filters: readonly {
  key: BoardStatusFilterKey
  label: string
  matches: (task: Task) => boolean
  icon: LucideIcon | null
  tone: string
}[] = [
  { key: 'all', label: '全部', matches: () => true, icon: null, tone: '' },
  { key: 'intervention', label: '需人工介入', matches: needsIntervention, icon: AlertTriangle, tone: 'text-warning' },
  { key: 'running', label: '运行中', matches: (task: Task) => task.kind === 'parent' ? laneOf(task) === 'doing' : isRunningTask(task), icon: Zap, tone: 'text-info' },
]

/** Toggle text per I-23: 「+ 设计中 (N)」 while folded, 「✓ 已完成 (N)」 for the done lane. */
const LANE_TOGGLE_MARK: Record<ToggleableLaneKey, LucideIcon> = { design: Plus, merge: Plus, done: Check, canceled: Plus }

/**
 * The label filter folded behind one button next to the search box (T-191 C2): 「全部标签 / bug / 优化 / …」
 * live in its menu instead of a row of their own. A chosen label shows on the button so it is never hidden.
 */
function LabelFilterButton({ labels, label, onChange }: { labels: string[]; label?: string; onChange: (label?: string) => void }) {
  const { t } = useTranslation()
  const choices = distinctLabels(label ? [...labels, label] : labels)
  const current = choices.find(choice => labelKey(choice) === labelKey(label ?? ''))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="label-filter-button"
        aria-label={t('board.filterAria', { label: current ?? t('labels.all') })}
        className={cn(
          'inline-flex h-8 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-muted [@media(pointer:coarse)]:h-11',
          current ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90 data-popup-open:bg-primary/90' : 'bg-background text-foreground',
        )}
      >
        <ListFilter className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{current ?? t('board.filterButton')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('labels.filter')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            data-testid="label-filters"
            value={current ? labelKey(current) : ''}
            onValueChange={(value: string) => onChange(choices.find(choice => labelKey(choice) === value))}
          >
            {['', ...choices].map(choice => (
              <DropdownMenuRadioItem key={choice} value={choice ? labelKey(choice) : ''} closeOnClick className="min-h-9 gap-2 rounded-lg [@media(pointer:coarse)]:min-h-11">
                {choice ? <><Tag className="text-muted-foreground" aria-hidden /><span className="truncate">{choice}</span></> : t('labels.all')}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The 运行中 chip counts real runs, so it matches the space page; unknown stays 「未知」, never 0. */
const runningLabel = (count?: number) => count ?? '未知'

function BoardHeader({
  headerAction,
  runningCount,
  counts = EMPTY_BOARD_COUNTS,
  filter = 0,
  onFilter,
  query = '',
  onQuery,
  laneProblems,
  laneVisibility = DEFAULT_BOARD_LANE_VISIBILITY,
  onToggleLane,
  labelFilter,
  limitNotice,
}: {
  headerAction?: ReactNode
  /** Real runs occupying slots (same source as the space page); undefined when unknown. */
  runningCount?: number
  counts?: BoardCounts
  filter?: number
  onFilter?: (value: number) => void
  query?: string
  onQuery?: (value: string) => void
  laneProblems?: Record<ToggleableLaneKey, number>
  laneVisibility?: BoardLaneVisibility
  onToggleLane?: (lane: ToggleableLaneKey) => void
  labelFilter?: ReactNode
  limitNotice?: ReactNode
}) {
  const { t } = useTranslation()
  // I-23 / T-340: status segments, search, label filter, new task, folded-lane toggles, and right-aligned limit hint.
  // Narrow boards wrap controls naturally without horizontal overflow or layout shift when the limit hint disappears.
  return (
    <div data-testid="board-toolbar" className="flex flex-wrap items-center gap-2 border-b bg-toolbar px-2 py-2.5 @sm:px-5">
      <div role="group" aria-label="筛选任务" data-testid="status-filters" className="filter-row @min-[66rem]:flex-none">
        {filters.map(({ key, label, icon: Icon, tone }, i) => (
          <button key={label} type="button" className="filter-chip" data-status-filter={key} aria-pressed={filter === i} disabled={!onFilter} onClick={() => onFilter?.(i)}>
            {Icon && <Icon className={cn('size-3.5', tone)} aria-hidden />}{label}<span className="filter-count" data-testid={`status-filter-count-${key}`}>({key === 'running' ? runningLabel(runningCount) : statusFilterCount(counts, key)})</span>
          </button>
        ))}
      </div>
      <label className="relative flex min-w-0 flex-[1_1_9rem] items-center @min-[66rem]:min-w-40 @min-[66rem]:max-w-80">
        <Search className="pointer-events-none absolute start-2.5 size-4 text-muted-foreground" aria-hidden />
        <Input id="board-search" aria-label="筛选任务、负责人或标签" type="search" className="ps-8 text-sm [@media(pointer:coarse)]:h-11" placeholder="筛选任务、负责人或标签…" value={query} disabled={!onQuery} onChange={e => onQuery?.(e.target.value)} />
      </label>
      {labelFilter}
      {headerAction}
      <div
        role="group"
        aria-label={t('board.hiddenLanesAria')}
        data-testid="lane-toggles"
        className="hidden min-[769px]:flex flex-wrap items-center gap-1.5"
      >
        {TOGGLEABLE_LANES.map((laneKey) => {
          const open = laneVisibility[laneKey]
          const count = counts.lanes[laneKey]
          const problems = laneProblems?.[laneKey] ?? 0
          const laneTitle = t(`board.${laneKey}`)
          const hasReminder = hasHiddenLaneReminder(laneKey, open, problems)
          const Mark = open ? ChevronUp : LANE_TOGGLE_MARK[laneKey]
          return (
            <button
              key={laneKey}
              type="button"
              data-testid={`toggle-${laneKey}-lane`}
              data-lane-toggle={laneKey}
              data-has-tasks={count > 0 ? 'true' : 'false'}
              data-lane-reminder={hasReminder ? 'true' : undefined}
              aria-pressed={open}
              aria-controls={open ? `lane-${laneKey}-section` : undefined}
              aria-label={[
                t(open ? 'board.laneToggleCollapseAria' : 'board.laneToggleExpandAria', { lane: laneTitle, count }),
                hasReminder ? t('board.laneProblem', { count: problems }) : '',
              ].filter(Boolean).join('，')}
              title={hasReminder ? t('board.laneProblem', { count: problems }) : undefined}
              disabled={!onToggleLane}
              onClick={() => onToggleLane?.(laneKey)}
              className="filter-chip relative tabular-nums"
            >
              <Mark className="size-3.5 shrink-0" aria-hidden />
              <span>{laneTitle}</span>
              <span className="filter-count" data-testid={`lane-toggle-count-${laneKey}`}>({count})</span>
              {hasReminder && (
                <span data-testid={`lane-reminder-${laneKey}`} className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full bg-destructive ring-2 ring-toolbar" aria-hidden />
              )}
            </button>
          )
        })}
      </div>
      {limitNotice && (
        <div className="ms-auto max-w-full min-w-0 shrink-0">
          {limitNotice}
        </div>
      )}
    </div>
  )
}

const mainTabs = ['todo', 'doing', 'verify'] as const
type MobileTab = BoardLaneKey
const tabTitles = {
  todo: '待办', doing: '进行中', verify: '验收中', design: '设计中', merge: '合并中', done: '已完成', canceled: '已取消',
}
const emptyHints = {
  todo: '新建的待办任务会显示在这里。', doing: '开发或调查开始后，任务会显示在这里。',
  verify: '任务进入验收阶段后会显示在这里。', design: '设计中和等待批准的任务会显示在这里。',
  merge: '等待合并和正在合并的任务会显示在这里。', done: '任务完成后会显示在这里。', canceled: '任务取消后会显示在这里。',
}

function hasProblem(task: Task) {
  if (task.state === 'canceled') return false
  return !!task.parkedReason || !!task.queueWait || /失败|阻塞|blocked|failed/i.test(task.waiting ?? '') ||
    task.criteria.some(c => c.status === 'fail' || c.status === 'error') ||
    task.flags.some(flag => /失败|阻塞|blocked|failed/i.test(flag))
}

function LaneSwitcher({ tabs, counts, active, onSelect, subtasks, showCanceled, onToggleCanceled, limitNotice }: {
  showCanceled: boolean
  onToggleCanceled: () => void
  tabs: Record<MobileTab, Task[]>
  counts: BoardCounts
  active: MobileTab
  onSelect: (lane: MobileTab) => void
  subtasks: Map<string, Task[]>
  limitNotice?: ReactNode
}) {
  const moreActive = TOGGLEABLE_LANES.some(key => key === active)
  const problemCount = (key: ToggleableLaneKey) => tabs[key].filter(task =>
    hasProblem(task) || subtasks.get(task.id)?.some(child => isBlockedSubtask(child) || hasProblem(child))
  ).length
  const problems = TOGGLEABLE_LANES.reduce((sum, key) => sum + problemCount(key), 0)
  const button = 'flex min-h-11 min-w-0 whitespace-nowrap items-center justify-center gap-x-1 rounded-full px-1 text-[13px] font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <div data-lane-switcher className="sticky top-0 z-10 border-b bg-toolbar px-2 py-1.5">
      <div className="flex items-stretch rounded-full bg-muted p-1">
        <div role="tablist" aria-label="任务队列" data-testid="lane-switcher" className="flex min-w-0 flex-[3]">
          {mainTabs.map((key, index) => (
            <button
              key={key}
              type="button"
              role="tab"
              data-lane-tab={key}
              aria-selected={active === key}
              aria-controls="mobile-lane"
              tabIndex={active === key || (moreActive && index === 0) ? 0 : -1}
              className={cn(button, 'flex-1 aria-selected:bg-primary aria-selected:text-primary-foreground')}
              onClick={() => onSelect(key)}
              onKeyDown={event => {
                const n = mainTabs.length
                const next = { ArrowRight: (index + 1) % n, ArrowLeft: (index + n - 1) % n, Home: 0, End: n - 1 }[event.key]
                if (next === undefined) return
                event.preventDefault()
                onSelect(mainTabs[next])
                event.currentTarget.parentElement?.querySelectorAll('button')[next].focus()
              }}
            >
              <span>{tabTitles[key]}</span>
              <span className="text-xs" data-testid={`lane-tab-count-${key}`}>{counts.lanes[key]}</span>
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger data-testid="mobile-more-lanes" className={cn(button, 'flex-1', moreActive && 'bg-background')}>
            更多
            {problems > 0 && <span className="inline-flex items-center gap-1 text-xs text-destructive" aria-live="polite">
              <span className="size-1.5 rounded-full bg-destructive" aria-hidden />{problems}<span className="sr-only"> 项失败或阻塞</span>
            </span>}
            <ChevronDown className="size-3.5" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            {TOGGLEABLE_LANES.filter(key => key !== 'canceled').map(key => (
              <DropdownMenuItem key={key} data-lane-tab={key} className="min-h-11" onClick={() => onSelect(key)}>
                {tabTitles[key]}
                {problemCount(key) > 0 && <span className="size-1.5 rounded-full bg-destructive" aria-label="有失败或阻塞的任务" />}
                <span className="ms-auto tabular-nums" data-testid={`lane-tab-count-${key}`}>{counts.lanes[key]}</span>
                {active === key && <Check aria-hidden />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuCheckboxItem className="min-h-11" checked={showCanceled} onCheckedChange={onToggleCanceled} closeOnClick data-lane-tab="canceled" data-testid="toggle-canceled-lane">
              {tabTitles.canceled}
              <span className="ms-auto tabular-nums" data-testid="lane-tab-count-canceled">{counts.lanes.canceled}</span>
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {limitNotice && (
        <div data-testid="mobile-limit-row" className="flex items-center justify-end pt-1">
          {limitNotice}
        </div>
      )}
    </div>
  )
}

function LaneHeader({
  laneKey,
  sortable,
  count,
}: {
  laneKey: BoardLaneKey
  sortable: boolean
  count?: number
}) {
  const { t } = useTranslation()
  const meta = LANE_META[laneKey]
  const Icon = meta.icon
  const title = t(`board.${laneKey}`)
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 pt-0.5 pb-1.5">
      <div className="flex items-center gap-1.5">
        <Icon className={cn('size-4 shrink-0', meta.iconClass)} aria-hidden />
        <h3 id={`lane-${laneKey}`} className="text-[15px] leading-[1.3] font-semibold text-balance">
          {title}
        </h3>
        {count !== undefined && (
          <span
            data-testid={`lane-count-${laneKey}`}
            aria-label={t('board.laneCount', { count })}
            className="inline-grid h-5 min-w-5 place-items-center rounded-full border bg-muted px-1.5 text-xs text-muted-foreground tabular-nums"
          >
            {count}
          </span>
        )}
      </div>
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        {sortable ? (
          <ArrowUpDown className="size-3 shrink-0" aria-hidden />
        ) : (
          <Lock className="size-3 shrink-0" aria-hidden />
        )}
        {sortable ? t('board.sortable') : t('board.locked')}
      </span>
    </header>
  )
}

export function TaskBoardSkeleton({ headerAction }: { headerAction?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className={BOARD_WRAP} aria-busy="true">
      <div className="max-[769px]:hidden"><BoardHeader headerAction={headerAction} /></div>
      <div className={BOARD_ROW} aria-label={t('board.ariaLabel')}>
        {defaultLanes.map((lane) => (
          <section
            key={lane.key}
            data-lane={lane.key}
            aria-labelledby={`lane-${lane.key}`}
            className={BOARD_LANE}
          >
            <LaneHeader laneKey={lane.key} sortable={lane.sortable} />
            <ul className="grid content-start gap-2" aria-hidden="true">
              {Array.from({ length: LANE_META[lane.key].skeletonCount }, (_, idx) => (
                <li key={idx} className="grid min-w-0 gap-2 rounded-[var(--radius)] border bg-card p-3">
                  <div className="flex min-h-5 items-center">
                    <Skeleton className="h-3.5 w-10" />
                  </div>
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3.5 w-1/2" />
                  <div className="mt-1 flex min-h-11 items-center justify-between gap-2 md:min-h-8">
                    <div className="flex items-center gap-1.5">
                      <Skeleton className="h-5 w-16 rounded-full" />
                      <Skeleton className="h-5 w-14 rounded-full" />
                    </div>
                    <Skeleton className="h-5 w-10" />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

export function TaskBoardError({ onRetry, headerAction }: { onRetry: () => void; headerAction?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className={BOARD_WRAP} role="alert">
      <div className="max-[769px]:hidden"><BoardHeader headerAction={headerAction} /></div>
      <div className={BOARD_ROW} aria-label={t('board.ariaLabel')}>
        {defaultLanes.map((lane) => {
          const laneTitle = t(`board.${lane.key}`)
          return (
            <section
              key={lane.key}
              data-lane={lane.key}
              aria-labelledby={`lane-${lane.key}`}
              className={BOARD_LANE}
            >
              <LaneHeader laneKey={lane.key} sortable={lane.sortable} />
              <div className="grid content-start justify-items-start gap-2 px-2 py-3">
                <span className="grid size-8 place-items-center text-destructive" aria-hidden>
                  <AlertTriangle className="size-5" />
                </span>
                <h4 className="text-[15px] leading-[1.3] font-semibold text-balance">
                  {t('board.errorTitle', { lane: laneTitle })}
                </h4>
                <p className="text-[13px] text-muted-foreground text-pretty">{t('board.errorDetail')}</p>
                <Button type="button" size="touch" className="mt-1" onClick={onRetry}>
                  {t('board.retry')}
                </Button>
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

export function TaskBoard({
  projectId,
  tasks,
  bots,
  toolbar,
  headerAction,
  emptyAction,
  label,
  onLabelChange,
}: {
  projectId: string
  tasks: Task[]
  bots: Bot[]
  toolbar?: 'search' | 'filter'
  headerAction?: ReactNode
  emptyAction?: ReactNode
  label?: string
  onLabelChange?: (label?: string) => void
}) {
  const { t } = useTranslation()
  const spaces = useSpaces()
  const limitedImpacts = useMemo(() => collectLimitedEngineImpacts(spaces.data, tasks), [spaces.data, tasks])
  const limitNotice = limitedImpacts.length > 0
    ? <BoardEngineLimitNotice impacts={limitedImpacts} bots={bots} />
    : null
  // Polled every 3 s so the running count drops back within seconds after a run ends.
  const slots = useSlotSnapshot()
  const runs = useMemo(() => projectRuns(slots.data, projectId), [slots.data, projectId])
  // mutate is stable; the mutation result object is not, and must not re-bind the drag listeners mid-drag.
  const { mutate: moveTask } = useMoveTask(projectId)
  const boardRef = useRef<HTMLDivElement>(null)
  const laneEls = useRef(new Map<BoardLaneKey, HTMLElement>())
  const listEls = useRef(new Map<BoardLaneKey, HTMLOListElement>())
  const ghostRef = useRef<HTMLDivElement>(null)
  const dropSlotRef = useRef<HTMLLIElement>(null)

  const pendingRef = useRef<PendingDrag | null>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const restoreFocusTaskIdRef = useRef<string | null>(null)

  const [holdingId, setHoldingId] = useState<string | null>(null)
  const [dragView, setDragView] = useState<DragViewState | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(0)
  const [lanesByProject, setLanesByProject] = useState<Record<string, BoardLaneVisibility>>(() => ({
    [projectId]: loadBoardLaneVisibility(projectId),
  }))
  const laneVisibility = lanesByProject[projectId] ?? loadBoardLaneVisibility(projectId)
  const desktop = useIsDesktop('(min-width: 769px)')
  const toggleLane = useCallback((laneKey: ToggleableLaneKey) => {
    setLanesByProject((prev) => {
      const current = prev[projectId] ?? loadBoardLaneVisibility(projectId)
      const next = toggleBoardLane(current, laneKey)
      saveBoardLaneVisibility(projectId, next)
      return { ...prev, [projectId]: next }
    })
  }, [projectId])
  const labels = useMemo(() => distinctLabels(tasks.flatMap((task) => task.labels ?? [])), [tasks])
  const allChildren = useMemo(() => subtasksByParent(tasks), [tasks])
  const subtasks = useMemo(() => subtasksByParent(tasks.filter(task => task.state !== 'canceled')), [tasks])
  // Match child labels on their parent without narrowing the group used for progress.
  const labeled = useMemo(() => {
    const cards = boardCards(tasks, allChildren)
    if (!label) return cards
    const matches = (task: Task) => task.labels?.some(item => labelKey(item) === labelKey(label))
    return cards.filter(task => matches(task) || subtasks.get(task.id)?.some(matches))
  }, [label, tasks, subtasks, allChildren])
  const topLevel = useMemo(() => BOARD_LANES.flatMap(l => laneCards(labeled, l.key)), [labeled])
  const designAll = useMemo(() => laneCards(labeled, 'design'), [labeled])
  const mergeAll = useMemo(() => laneCards(labeled, 'merge'), [labeled])
  // Failed or blocked cards per folded lane, counted before search and status filters so a fold never hides them.
  const laneProblems = useMemo<Record<ToggleableLaneKey, number>>(() => {
    const problems = (list: Task[]) => list.filter(task => hasLaneProblem(task) || (subtasks.get(task.id) ?? []).some(isBlockedSubtask)).length
    return { design: problems(designAll), merge: problems(mergeAll), done: 0, canceled: 0 }
  }, [designAll, mergeAll, subtasks])
  const trimmedQuery = query.trim()
  const searchState = useMemo(
    () =>
      buildBoardSearchState(topLevel, subtasks, query, {
        bots,
        priorityLabel: (priority) => t(`board.priority.${priority}`),
        sizeLabel: (size) => t(`board.difficulty.${size}`),
      }),
    [topLevel, subtasks, query, bots, t],
  )
  const matchesQuery = useCallback(
    (task: Task) =>
      !searchState.active ||
      searchState.directCardIds.has(task.id) ||
      searchState.matchedSubtasksByParent.has(task.id),
    [searchState],
  )
  const searched = useMemo(
    () => topLevel.filter(matchesQuery),
    [topLevel, matchesQuery],
  )
  const baseLanes = useMemo(() => groupTasksByLane(searched), [searched])
  const lanesMap = useMemo(
    () => (filter === 0 ? baseLanes : groupTasksByLane(searched.filter(filters[filter].key === 'running'
      ? (task: Task) => !!runs?.some(run => run.taskId === task.id || subtasks.get(task.id)?.some(child => child.id === run.taskId))
      : filters[filter].matches))),
    [baseLanes, filter, searched, runs, subtasks],
  )
  const boardCounts = useMemo(
    () => computeBoardCounts(lanesMap, baseLanes),
    [lanesMap, baseLanes],
  )
  const [activeTab, setActiveTab] = useState<MobileTab>(() => laneVisibility.canceled ? 'canceled' : 'todo')
  const [manualTabDuringSearch, setManualTabDuringSearch] = useState<{ query: string; tab: MobileTab } | null>(null)
  const handleSelectMobileTab = useCallback((next: MobileTab) => {
    if (trimmedQuery) {
      setManualTabDuringSearch({ query: trimmedQuery, tab: next })
      return
    }
    setManualTabDuringSearch(null)
    setActiveTab(next)
  }, [trimmedQuery])
  const effectiveLaneVisibility = useMemo<BoardLaneVisibility>(() => {
    if (!searchState.active) return laneVisibility
    return {
      canceled: laneVisibility.canceled,
      design: laneVisibility.design || lanesMap.design.length > 0,
      merge: laneVisibility.merge || lanesMap.merge.length > 0,
      done: laneVisibility.done || lanesMap.done.length > 0,
    }
  }, [searchState.active, laneVisibility, lanesMap.design.length, lanesMap.merge.length, lanesMap.done.length])
  const selectedKey: MobileTab = useMemo(() => {
    if (desktop || !searchState.active) return activeTab
    if (manualTabDuringSearch?.query === trimmedQuery) return manualTabDuringSearch.tab
    return findBestMobileTab(lanesMap, activeTab, subtasks, searchState, query) ?? activeTab
  }, [desktop, searchState, activeTab, manualTabDuringSearch, trimmedQuery, lanesMap, subtasks, query])
  const activeKey = selectedKey === 'canceled' && !laneVisibility.canceled ? 'todo' : selectedKey
  const displayedLanes = desktop ? visibleBoardLanes(effectiveLaneVisibility) : BOARD_LANES.filter(l => l.key === activeKey)
  const visibleCards = useMemo(
    () => (desktop ? displayedLanes.flatMap(l => lanesMap[l.key]) : lanesMap[activeKey]),
    [desktop, displayedLanes, lanesMap, activeKey],
  )
  const scrollTarget = useMemo(
    () => findSearchScrollTarget(visibleCards, subtasks, searchState, query),
    [visibleCards, subtasks, searchState, query],
  )
  const lastScrollKeyRef = useRef('')
  useEffect(() => {
    if (!trimmedQuery || !scrollTarget) {
      if (!trimmedQuery) lastScrollKeyRef.current = ''
      return
    }
    const scrollKey = `${trimmedQuery}:${scrollTarget.kind}:${scrollTarget.parentId ?? ''}:${scrollTarget.taskId}`
    if (lastScrollKeyRef.current === scrollKey) return
    let executed = false
    const scrollToTarget = () => {
      const root = boardRef.current
      if (!root) return
      let targetEl: HTMLElement | null = null
      if (scrollTarget.kind === 'subtask') {
        const rows = root.querySelectorAll<HTMLElement>('[data-subtask-id]')
        for (const row of rows) {
          if (row.dataset.subtaskId !== scrollTarget.taskId) continue
          if (!scrollTarget.parentId || row.closest<HTMLElement>('[data-task-id]')?.dataset.taskId === scrollTarget.parentId) {
            targetEl = row
            break
          }
        }
      } else {
        const cards = root.querySelectorAll<HTMLElement>('[data-task-id]')
        for (const card of cards) {
          if (card.dataset.taskId === scrollTarget.taskId) {
            targetEl = card
            break
          }
        }
      }
      if (targetEl) {
        executed = true
        lastScrollKeyRef.current = scrollKey
        scrollMatchIntoViewIfNeeded(targetEl, root)
      }
    }
    const raf = requestAnimationFrame(scrollToTarget)
    const timer = scrollTarget.kind === 'subtask' ? window.setTimeout(scrollToTarget, 280) : undefined
    return () => {
      cancelAnimationFrame(raf)
      if (timer !== undefined) window.clearTimeout(timer)
      if (!executed && lastScrollKeyRef.current === scrollKey) lastScrollKeyRef.current = ''
    }
  }, [trimmedQuery, scrollTarget])
  const boardRowClass = desktop ? BOARD_ROW_BY_COUNT[displayedLanes.length] : 'min-w-0 flex-1 p-3'
  const activeCount = BOARD_LANES.reduce((n, l) => (l.key === 'done' || l.key === 'canceled' ? n : n + lanesMap[l.key].length), 0)
  const tasksRef = useRef(tasks)
  const lanesRef = useRef(lanesMap)
  useEffect(() => {
    tasksRef.current = tasks
    // Drag targets use the same positions as the cards shown on screen.
    lanesRef.current = lanesMap
  }, [tasks, lanesMap])

  const botOf = (id?: string) => bots.find((b) => b.id === id)

  const announce = useCallback((msg: string) => {
    setAnnouncement('')
    requestAnimationFrame(() => setAnnouncement(msg))
  }, [])

  const clearPending = useCallback(() => {
    const p = pendingRef.current
    if (!p) return
    if (p.timer !== undefined) window.clearTimeout(p.timer)
    pendingRef.current = null
    setHoldingId(null)
  }, [])

  const positionGhost = useCallback((point: Point) => {
    const ghostEl = ghostRef.current
    const drag = dragRef.current
    const laneEl = drag ? laneEls.current.get(drag.laneKey) : undefined
    if (!ghostEl || !drag || !laneEl) return
    const area = laneEl.getBoundingClientRect()
    const ghostW = ghostEl.offsetWidth || drag.ghostWidth
    const minLeft = point.clientX >= area.left && point.clientX <= area.right ? area.left + area.width * 0.45 : 0
    const left = Math.min(document.documentElement.clientWidth - ghostW - 4, Math.max(minLeft, point.clientX - ghostW / 2))
    const top = point.clientY + (drag.kind === 'touch' ? 20 : 10)
    ghostEl.style.transform = `translate3d(${left}px, ${top}px, 0)`
  }, [])

  const updateDragSlot = useCallback(
    (targetIndex: number, valid: boolean) => {
      const drag = dragRef.current
      if (!drag) return
      if (drag.targetIndex === targetIndex && drag.valid === valid) return
      drag.targetIndex = targetIndex
      drag.valid = valid
      setDragView((prev) => (prev ? { ...prev, targetIndex, valid } : null))
      announce(valid ? t('board.dropAt', { pos: targetIndex + 1 }) : t('board.dropOutside'))
    },
    [announce, t],
  )

  const moveDrag = useCallback(
    (point: Point) => {
      const drag = dragRef.current
      const laneEl = drag ? laneEls.current.get(drag.laneKey) : undefined
      const listEl = drag ? listEls.current.get(drag.laneKey) : undefined
      if (!drag || !laneEl || !listEl) return
      drag.point = point
      positionGhost(point)

      const area = laneEl.getBoundingClientRect()
      const box = listEl.getBoundingClientRect()
      const valid =
        point.clientX >= area.left &&
        point.clientX <= area.right &&
        point.clientY >= area.top &&
        point.clientY <= box.bottom + 16
      if (!valid) {
        updateDragSlot(drag.targetIndex, false)
        return
      }
      const y = point.clientY - box.top
      updateDragSlot(computeDropSlotIndex(drag.centers, y), true)
    },
    [positionGhost, updateDragSlot],
  )

  const finishDrag = useCallback(
    (commit: boolean, restoreFocus = commit) => {
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      if (drag.frame !== undefined) cancelAnimationFrame(drag.frame)
      document.documentElement.classList.remove('board-grabbing')
      setDragView(null)

      if (commit && drag.valid && drag.targetIndex !== drag.originalIndex) {
        const payload = computeMovePayload(tasksRef.current, drag.laneKey, drag.taskId, drag.targetIndex, lanesRef.current[drag.laneKey])
        const targetPos = drag.targetIndex + 1
        if (drag.kind === 'keyboard' && restoreFocus) {
          restoreFocusTaskIdRef.current = drag.taskId
        }
        moveTask(
          { taskId: drag.taskId, ...payload },
          {
            onError: () => {
              toast.error(t('board.orderFailed'), { id: 'board-order' })
            },
          },
        )
        const msg = t('board.movedToast', { id: drag.taskId, pos: targetPos })
        announce(msg)
        toast.success(msg, { id: 'board-order' })
      } else {
        announce(commit && drag.valid ? t('board.orderUnchanged') : t('board.orderCanceled'))
        if (drag.kind === 'keyboard' && restoreFocus) {
          drag.handle.focus({ preventScroll: true })
        }
      }
    },
    [announce, moveTask, t],
  )

  const lift = useCallback(
    (
      handle: HTMLButtonElement,
      laneKey: BoardLaneKey,
      taskId: string,
      kind: 'pointer' | 'touch' | 'keyboard',
      point?: Point,
      id?: number,
    ) => {
      if (!BOARD_LANES.find((l) => l.key === laneKey)?.sortable) return
      const listEl = listEls.current.get(laneKey)
      if (!listEl) return
      const cards = Array.from(listEl.querySelectorAll<HTMLLIElement>(':scope > li[data-task-id]'))
      const cardEl = cards.find((el) => el.dataset.taskId === taskId)
      if (!cardEl) return
      const task = lanesRef.current[laneKey].find((item) => item.id === taskId)
      if (!task) return

      // Batch all layout reads before any writes (U-77).
      const listTop = listEl.getBoundingClientRect().top
      const bounds = cardEl.getBoundingClientRect()
      const centers = cards.map((item) => {
        const rect = item.getBoundingClientRect()
        return rect.top + rect.height / 2 - listTop
      })
      const originalIndex = cards.indexOf(cardEl)
      const ghostWidth = Math.min(bounds.width * 0.52, 208)

      const active: ActiveDrag = {
        kind,
        laneKey,
        taskId,
        taskTitle: task.title,
        handle,
        centers,
        count: cards.length,
        originalIndex,
        targetIndex: originalIndex,
        valid: true,
        slotHeight: bounds.height,
        ghostWidth,
        id,
        point,
      }
      dragRef.current = active
      if (point) {
        document.documentElement.classList.add('board-grabbing')
      }
      setDragView({
        laneKey,
        taskId,
        taskTitle: task.title,
        kind,
        targetIndex: originalIndex,
        valid: true,
        slotHeight: bounds.height,
        ghostWidth,
      })
      announce(t('board.dropAt', { pos: originalIndex + 1 }))

      if (point) {
        const scrollStep = () => {
          const cur = dragRef.current
          const curList = cur ? listEls.current.get(cur.laneKey) : undefined
          if (!cur || !cur.point || !curList) return
          const edge = 64
          const boundsRect = curList.getBoundingClientRect()
          const scroller = findScrollContainer(curList)
          const viewTop = scroller ? scroller.getBoundingClientRect().top : 0
          const viewBottom = scroller ? scroller.getBoundingClientRect().bottom : document.documentElement.clientHeight
          const pt = cur.point
          let step = 0
          if (pt.clientX >= boundsRect.left - 12 && pt.clientX <= boundsRect.right + 12) {
            if (pt.clientY < viewTop + edge && boundsRect.top < viewTop + edge) {
              step = -(viewTop + edge - pt.clientY) / 5
            } else if (pt.clientY > viewBottom - edge && boundsRect.bottom > viewBottom - edge) {
              step = (pt.clientY - (viewBottom - edge)) / 5
            }
          }
          if (step) {
            if (scroller) {
              const prev = scroller.scrollTop
              scroller.scrollTop += step
              if (scroller.scrollTop !== prev) moveDrag(pt)
            } else {
              const prev = window.scrollY
              window.scrollBy(0, step)
              if (window.scrollY !== prev) moveDrag(pt)
            }
          }
          cur.frame = requestAnimationFrame(scrollStep)
        }
        active.frame = requestAnimationFrame(scrollStep)
      }
    },
    [announce, moveDrag, t],
  )

  useLayoutEffect(() => {
    if (dragView && dragRef.current?.point && ghostRef.current) {
      positionGhost(dragRef.current.point)
    }
  }, [dragView, positionGhost])

  useLayoutEffect(() => {
    if (dragView?.kind === 'keyboard' && dropSlotRef.current) {
      dropSlotRef.current.scrollIntoView({ block: 'nearest' })
    }
  }, [dragView?.kind, dragView?.targetIndex])

  useLayoutEffect(() => {
    const taskId = restoreFocusTaskIdRef.current
    if (!taskId || dragView) return
    restoreFocusTaskIdRef.current = null
    const handle = boardRef.current?.querySelector<HTMLButtonElement>(`button[data-drag-handle][data-task-id="${taskId}"]`)
    handle?.focus({ preventScroll: true })
  }, [tasks, dragView])

  useEffect(() => {
    const boardEl = boardRef.current
    if (!boardEl) return

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      const handle = target?.closest<HTMLButtonElement>('button[data-drag-handle]')
      if (!handle || e.pointerType === 'touch' || e.button !== 0 || dragRef.current || pendingRef.current) return
      const taskId = handle.dataset.taskId
      const laneKey = handle.dataset.lane as BoardLaneKey | undefined
      if (!taskId || !laneKey) return
      try {
        handle.setPointerCapture(e.pointerId)
      } catch {
        /* synthetic events without an active pointer id can safely skip capture */
      }
      pendingRef.current = {
        kind: 'pointer',
        laneKey,
        taskId,
        handle,
        point: { clientX: e.clientX, clientY: e.clientY },
        id: e.pointerId,
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingRef.current
      if (pending?.kind === 'pointer' && pending.id === e.pointerId) {
        const pt = { clientX: e.clientX, clientY: e.clientY }
        if (pointDistance(pt, pending.point) > POINTER_START_DIST) {
          const { handle, laneKey, taskId, point } = pending
          clearPending()
          lift(handle, laneKey, taskId, 'pointer', point, e.pointerId)
          moveDrag(pt)
          return
        }
      }
      if (dragRef.current?.kind === 'pointer' && dragRef.current.id === e.pointerId) {
        moveDrag({ clientX: e.clientX, clientY: e.clientY })
      }
    }

    const onPointerUp = (e: PointerEvent) => {
      if (pendingRef.current?.kind === 'pointer' && pendingRef.current.id === e.pointerId) {
        clearPending()
      }
      if (dragRef.current?.kind === 'pointer' && dragRef.current.id === e.pointerId) {
        moveDrag({ clientX: e.clientX, clientY: e.clientY })
        finishDrag(true)
      }
    }

    const onPointerCancel = (e: PointerEvent) => {
      if (pendingRef.current?.kind === 'pointer' && pendingRef.current.id === e.pointerId) {
        clearPending()
      }
      if (dragRef.current?.kind === 'pointer' && dragRef.current.id === e.pointerId) {
        finishDrag(false)
      }
    }

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null
      const handle = target?.closest<HTMLButtonElement>('button[data-drag-handle]')
      if (!handle || e.touches.length !== 1 || pendingRef.current || dragRef.current) return
      const taskId = handle.dataset.taskId
      const laneKey = handle.dataset.lane as BoardLaneKey | undefined
      if (!taskId || !laneKey) return
      const touch = e.changedTouches[0]
      const point = { clientX: touch.clientX, clientY: touch.clientY }
      const touchId = touch.identifier
      setHoldingId(taskId)
      const timer = window.setTimeout(() => {
        clearPending()
        lift(handle, laneKey, taskId, 'touch', point, touchId)
      }, TOUCH_HOLD_MS)
      pendingRef.current = { kind: 'touch', laneKey, taskId, handle, point, id: touchId, timer }
    }

    const onTouchMove = (e: TouchEvent) => {
      const pending = pendingRef.current
      if (pending?.kind === 'touch') {
        const touch = findTouch(e.touches, pending.id)
        if (!touch || !e.cancelable || e.touches.length > 1 || pointDistance(touch, pending.point) > TOUCH_CANCEL_DIST) {
          clearPending()
        }
      }
      const drag = dragRef.current
      if (drag?.kind !== 'touch' || drag.id === undefined) return
      const touch = findTouch(e.touches, drag.id)
      if (!touch || !e.cancelable || e.touches.length > 1) {
        finishDrag(false)
        return
      }
      e.preventDefault()
      moveDrag({ clientX: touch.clientX, clientY: touch.clientY })
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (pendingRef.current?.kind === 'touch' && findTouch(e.changedTouches, pendingRef.current.id)) {
        clearPending()
      }
      const drag = dragRef.current
      if (drag?.kind !== 'touch' || drag.id === undefined) return
      const touch = findTouch(e.changedTouches, drag.id)
      if (!touch) return
      if (e.type === 'touchend') {
        if (e.cancelable) e.preventDefault()
        moveDrag({ clientX: touch.clientX, clientY: touch.clientY })
        finishDrag(true)
      } else {
        finishDrag(false)
      }
    }

    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('button[data-drag-handle]')) e.preventDefault()
    }

    const onDragStart = (e: DragEvent) => {
      e.preventDefault()
    }

    const onKeyDownGlobal = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (dragRef.current || pendingRef.current)) {
        e.preventDefault()
        clearPending()
        finishDrag(false, true)
      }
    }

    const onWindowBlur = () => {
      clearPending()
      finishDrag(false)
    }

    boardEl.addEventListener('pointerdown', onPointerDown)
    boardEl.addEventListener('touchstart', onTouchStart, { passive: true })
    boardEl.addEventListener('contextmenu', onContextMenu)
    boardEl.addEventListener('dragstart', onDragStart)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('touchend', onTouchEnd, { passive: false })
    window.addEventListener('touchcancel', onTouchEnd)
    document.addEventListener('keydown', onKeyDownGlobal)
    window.addEventListener('blur', onWindowBlur)

    return () => {
      clearPending()
      if (dragRef.current?.frame !== undefined) cancelAnimationFrame(dragRef.current.frame)
      dragRef.current = null
      document.documentElement.classList.remove('board-grabbing')
      boardEl.removeEventListener('pointerdown', onPointerDown)
      boardEl.removeEventListener('touchstart', onTouchStart)
      boardEl.removeEventListener('contextmenu', onContextMenu)
      boardEl.removeEventListener('dragstart', onDragStart)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
      document.removeEventListener('keydown', onKeyDownGlobal)
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [clearPending, finishDrag, lift, moveDrag])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, laneKey: BoardLaneKey, task: Task) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault()
      if (!dragRef.current) {
        lift(e.currentTarget, laneKey, task.id, 'keyboard')
      } else if (dragRef.current.kind === 'keyboard') {
        finishDrag(true)
      }
      return
    }
    if (dragRef.current?.kind !== 'keyboard' || dragRef.current.taskId !== task.id) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const maxIndex = Math.max(0, dragRef.current.count - 1)
      const next = dragRef.current.targetIndex + (e.key === 'ArrowDown' ? 1 : -1)
      updateDragSlot(Math.min(maxIndex, Math.max(0, next)), true)
    }
  }

  const handleBlur = (taskId: string) => {
    if (dragRef.current?.kind === 'keyboard' && dragRef.current.taskId === taskId) {
      finishDrag(false, false)
    }
  }

  const [pinnedId, setPinnedId] = useState<string>()
  const handlePin = (laneKey: BoardLaneKey, task: Task, buttonEl: HTMLButtonElement) => {
    if (dragRef.current || !BOARD_LANES.find((l) => l.key === laneKey)?.sortable) return
    const items = lanesRef.current[laneKey].filter(t => !t.queueWait && t.kind !== 'parent')
    const alreadyFirstInLane = items[0]?.id === task.id
    if (!alreadyFirstInLane || task.queuePos !== 1) {
      moveTask(
        { taskId: task.id, top: true },
        {
          onSuccess: () => setPinnedId(task.id),
          onError: () => {
            toast.error(t('board.orderFailed'), { id: 'board-order' })
          },
        },
      )
      requestAnimationFrame(() => {
        buttonEl.focus({ preventScroll: true })
        buttonEl.closest('li')?.scrollIntoView({ block: 'nearest' })
      })
    }
    if (alreadyFirstInLane && task.queuePos === 1) setPinnedId(task.id)
    const msg = t('board.pinnedToast', { id: task.id })
    announce(msg)
    toast.success(msg, { id: 'board-order' })
  }

  return (
    <div className={BOARD_WRAP} ref={boardRef}>
      {desktop ? <BoardHeader
        runningCount={runs?.length}
        counts={boardCounts}
        filter={filter}
        query={query}
        onQuery={setQuery}
        onFilter={index => {
          setFilter(index)
          if (!desktop && index === 3) setActiveTab('done')
        }}
        headerAction={headerAction}
        laneVisibility={laneVisibility}
        onToggleLane={toggleLane}
        laneProblems={laneProblems}
        labelFilter={onLabelChange && (labels.length > 0 || label) && (
          <LabelFilterButton labels={labels} label={label} onChange={onLabelChange} />
        )}
        limitNotice={limitNotice}
      /> : toolbar === 'search' ? (
        <div className="px-3 pt-2">
          <Input autoFocus id="board-search" type="search" aria-label="搜索任务" placeholder="搜索任务、负责人或标签" value={query} onChange={e => setQuery(e.target.value)} className="h-11 rounded-full bg-card"/>
        </div>
      ) : toolbar === 'filter' && (
        <div data-testid="mobile-filter-toolbar" className="flex flex-wrap items-center gap-2 px-3 pt-2">
          {filters.map(({ key, label }, index) => (
            <button key={label} type="button" className="filter-chip" data-status-filter={key} aria-pressed={filter === index}
              onClick={() => { setFilter(index); if (index === 2) setActiveTab('doing') }}>
              {label}
              <span className="filter-count" data-testid={`status-filter-count-${key}`}>({key === 'running' ? runningLabel(runs?.length) : statusFilterCount(boardCounts, key)})</span>
            </button>
          ))}
          {onLabelChange && <LabelFilterButton labels={labels} label={label} onChange={onLabelChange}/>}
          <button type="button" className="filter-chip" onClick={() => {setFilter(0); setQuery(''); onLabelChange?.(undefined)}}>清除筛选</button>
        </div>
      )}
      {desktop && <div className="mx-3 mt-2 mb-1"><BotSlots updatedAt={slots.dataUpdatedAt} spaces={slots.data} bots={bots} pid={projectId} /></div>}
      {!desktop && <LaneSwitcher showCanceled={laneVisibility.canceled} onToggleCanceled={() => {
        toggleLane('canceled')
        handleSelectMobileTab(laneVisibility.canceled ? (activeKey === 'canceled' ? 'todo' : activeKey) : 'canceled')
      }} tabs={lanesMap} counts={boardCounts} active={activeKey} onSelect={handleSelectMobileTab} subtasks={subtasks} limitNotice={limitNotice} />}
      <p className="sr-only" id="board-keyboard-help">
        {t('board.keyboardHelp')}
      </p>

      <div
        data-testid="kanban-board"
        aria-label={t('board.ariaLabel')}
        className={boardRowClass}
      >
        {displayedLanes.map((lane) => {
          const cards = lanesMap[lane.key]
          const items = lane.key === 'canceled' ? cards : cards.filter(task => !task.queueWait)
          const waiting = lane.key === 'canceled' ? [] : cards.filter(task => task.queueWait)
          const renderCard = (task: Task, isMoving = false) => (
            <BoardCard
              compact={!desktop}
              key={task.id}
              task={task}
              bot={botOf(task.botId)}
              bots={bots}
              subtasks={allChildren.get(task.id)}
              searchQuery={trimmedQuery}
              searchMatched={searchState.active && searchState.directCardIds.has(task.id)}
              matchedSubtaskIds={searchState.matchedSubtasksByParent.get(task.id)}
              laneKey={desktop ? lane.key : laneOf(task) ?? lane.key}
              pinned={task.queuePos === 1 && (pinnedId ? task.id === pinnedId : task.pinned)}
              sortable={(desktop || toolbar === 'filter') && !task.queueWait && lane.sortable && (desktop || laneOf(task) === lane.key) && task.kind !== 'parent' && items.length > 1 && !filter && !query}
              isMoving={isMoving}
              holding={holdingId === task.id}
              onHandleKeyDown={(e) => handleKeyDown(e, lane.key, task)}
              onHandleBlur={() => handleBlur(task.id)}
              onPin={(btn) => handlePin(lane.key, task, btn)}
            />
          )
          const laneTitle = t(`board.${lane.key}`)
          const emptyTitle = desktop
            ? lane.key === 'design' ? '暂无待批准的设计' : lane.key === 'merge' ? '暂无待合并任务' : lane.key === 'done' ? '暂无已完成任务' : t('board.emptyTitle', { lane: laneTitle })
            : `暂无${tabTitles[activeKey]}任务`
          const hasFilter = filter !== 0 || !!query.trim() || !!label
          const setLaneEl = (el: HTMLElement | null) => {
            if (el) laneEls.current.set(lane.key, el)
            else laneEls.current.delete(lane.key)
          }
          const setListEl = (el: HTMLOListElement | null) => {
            if (el) listEls.current.set(lane.key, el)
            else listEls.current.delete(lane.key)
          }
          return (
            <section
              key={lane.key}
              id={desktop ? `lane-${lane.key}-section` : 'mobile-lane'}
              role={desktop ? undefined : 'tabpanel'}
              aria-label={desktop ? undefined : tabTitles[activeKey]}
              ref={setLaneEl}
              data-lane={lane.key}
              aria-labelledby={desktop ? `lane-${lane.key}` : undefined}
              className={desktop ? BOARD_LANE : 'flex min-w-0 flex-col gap-2'}
            >
              {desktop ? <LaneHeader laneKey={lane.key} sortable={lane.sortable} count={boardCounts.lanes[lane.key]} /> :
                TOGGLEABLE_LANES.some(key => key === activeKey) && <h3 data-testid={`mobile-lane-heading-${activeKey}`} className="text-sm font-semibold">{tabTitles[activeKey]} ({boardCounts.lanes[activeKey]})</h3>}

              {cards.length === 0 ? (
                <div className="grid content-start justify-items-start gap-2 px-2 py-3">
                  <span className="grid size-8 place-items-center text-muted-foreground" aria-hidden>
                    <Inbox className="size-5" />
                  </span>
                  <h4 className="text-[15px] leading-[1.3] font-semibold text-balance">
                    {hasFilter ? '没有匹配的任务' : emptyTitle}
                  </h4>
                  <p className="text-[13px] text-muted-foreground text-pretty">
                    {hasFilter ? '更改筛选条件后查看其他任务' : desktop ? t(`board.empty.${lane.key}`) : emptyHints[activeKey]}
                  </p>
                  {lane.key === 'todo' && activeCount === 0 && !query && !filter && !label && emptyAction && <div className="mt-1">{emptyAction}</div>}
                </div>
              ) : (
                <ol
                  ref={setListEl}
                  role="list"
                  data-lane-list={lane.key}
                  className="grid content-start gap-2"
                >
                  {(() => {
                    const activeDragHere = dragView?.laneKey === lane.key ? dragView : null
                    const nodes: ReactNode[] = []
                    let otherIdx = 0
                    const renderSlot = () => {
                      if (!activeDragHere) return null
                      return (
                        <li
                          key="__drop-slot__"
                          ref={dropSlotRef}
                          data-testid="drop-slot"
                          data-slot-index={activeDragHere.targetIndex}
                          data-valid={activeDragHere.valid ? 'true' : 'false'}
                          aria-hidden="true"
                          style={{ minHeight: `${activeDragHere.slotHeight}px` }}
                          className={cn(
                            'flex items-center justify-start gap-1.5 rounded-[var(--radius)] border border-dashed px-3 text-[13px] font-semibold',
                            activeDragHere.valid
                              ? 'board-tint border-primary text-primary'
                              : 'border-muted-foreground bg-transparent text-muted-foreground',
                            activeDragHere.kind === 'keyboard' && 'outline-2 outline-offset-2 outline-primary',
                          )}
                        >
                          <ArrowUpDown className="size-4 shrink-0" aria-hidden />
                          <span>
                            {activeDragHere.valid
                              ? t('board.dropAt', { pos: activeDragHere.targetIndex + 1 })
                              : t('board.dropOutside')}
                          </span>
                        </li>
                      )
                    }

                    for (const task of items) {
                      const isMoving = activeDragHere?.taskId === task.id
                      if (activeDragHere && !isMoving && otherIdx === activeDragHere.targetIndex) {
                        nodes.push(renderSlot())
                      }
                      nodes.push(renderCard(task, isMoving))
                      if (!isMoving) otherIdx += 1
                    }
                    if (activeDragHere && activeDragHere.targetIndex >= otherIdx) {
                      nodes.push(renderSlot())
                    }
                    return nodes
                  })()}
                </ol>
              )}
              {waiting.length > 0 && <section aria-label="等待中" className="grid gap-2">
                <h4 className="px-1 text-sm font-medium">等待中 ({waiting.length})</h4>
                {!desktop ? <ol className="grid gap-2">{waiting.map(task => renderCard(task))}</ol> : waiting.map(task => <div key={task.id} data-task-id={task.id} className="min-w-0">
                  <TaskRow
                    task={task}
                    bot={botOf(task.botId)}
                    bots={bots}
                    subtasks={allChildren.get(task.id)}
                    searchQuery={trimmedQuery}
                    searchMatched={searchState.active && searchState.directCardIds.has(task.id)}
                    matchedSubtaskIds={searchState.matchedSubtasksByParent.get(task.id)}
                  />
                </div>)}
              </section>}
            </section>
          )
        })}
      </div>

      {dragView && dragView.kind !== 'keyboard' && (
        <div className="pointer-events-none fixed inset-0 z-40" aria-hidden="true">
          <div
            ref={ghostRef}
            data-testid="drag-ghost"
            style={{ width: `${dragView.ghostWidth}px` }}
            className="absolute start-0 top-0 grid gap-1 rounded-[var(--radius)] border border-primary bg-card px-2.5 py-2 shadow-lg"
          >
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{dragView.taskId}</span>
            <span className="text-sm leading-[1.4] font-semibold text-balance [overflow-wrap:anywhere]">{dragView.taskTitle}</span>
          </div>
        </div>
      )}

      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  )
}

function BoardCard({
  compact,
  task,
  bot,
  bots,
  subtasks,
  searchQuery,
  searchMatched,
  matchedSubtaskIds,
  laneKey,
  sortable,
  pinned,
  isMoving,
  holding,
  onHandleKeyDown,
  onHandleBlur,
  onPin,
}: {
  compact: boolean
  task: Task
  bot?: Bot
  bots: Bot[]
  subtasks?: Task[]
  searchQuery?: string
  searchMatched?: boolean
  matchedSubtaskIds?: ReadonlySet<string>
  laneKey: BoardLaneKey
  sortable: boolean
  pinned?: boolean
  isMoving: boolean
  holding: boolean
  onHandleKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void
  onHandleBlur: () => void
  onPin: (buttonEl: HTMLButtonElement) => void
}) {
  const { t } = useTranslation()
  const visibleChildren = subtasks?.filter(child => child.state !== 'canceled')
  const summary = parentSummary(task, subtasks)
  const action = useTaskAction()
  const blocked = laneKey === 'canceled' ? false : summary ? summary.status === 'blocked' : task.state === 'parked' || !!task.parkedReason
  const run = !summary && (laneKey === 'doing' || laneKey === 'verify') ? task.execution : undefined
  const taskLink = useRef<HTMLAnchorElement>(null)
  const checked = task.criteria.filter(c => c.status)
  const push = getTaskPushInfo(task)
  const pm = bots.find(b => b.role === 'pm' && !b.deleted)
  const dependencyError = task.queueWait === 'dependency_error'
  const [reasonOpen, setReasonOpen] = useState(false)
  // cardQueueText already carries the parked reason for waiting tasks; don't repeat it in the expanded reason.
  const queued = cardQueueText(task) || task.queueReason || ''
  const parked = task.parkedReason ? blockedReason(task) : ''
  const reason = [parked && !queued.includes(parked) ? parked : '', queued].filter(Boolean).join(' · ')
  const detailText = run ? run.trace.split('\n')[0] : bot ? '' : task.summary

  return (
    <li
      data-task-id={task.id}
      data-lane={laneKey}
      onClick={event => {
        // Keep text selectable and leave nested controls and portal clicks alone.
        const target = event.target
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return
        if (target.closest('button, a, [role="button"]') || window.getSelection()?.toString()) return
        taskLink.current?.click()
      }}
      data-sortable={sortable ? 'true' : 'false'}
      data-search-match={searchMatched ? 'true' : undefined}
      className={cn(
        'task-card relative isolate grid min-w-0 cursor-pointer grid-cols-1 gap-2 rounded-2xl border bg-card px-4 pt-3.5 pb-3 transition-colors',
        compact && 'flex flex-col rounded-xl gap-1.5',
        !compact && !blocked && run && 'border-info/80 bg-info/10',
        searchMatched && 'border-primary/60 ring-1 ring-primary/35',
        isMoving && 'board-moving',
      )}
    >
      {laneKey === 'canceled' ? <>
        <div className="flex flex-wrap items-center gap-1.5">
          <CardTaskChip task={task} bot={bot} />
          {bot && <CardBotChip bot={bot} completed={task.state === 'done'} />}
          <CardLabels labels={task.labels} />
          <TaskStateBadge state={displayState(task)} className="ms-auto" />
        </div>
        <Link to="/p/$pid/task/$tid" ref={taskLink} params={{pid: task.projectId, tid: task.id}}
          className="text-[15px] font-semibold [overflow-wrap:anywhere] hover:underline">{task.title}</Link>
        {task.parkedReason?.trim() && <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{blockedReason(task)}</p>}
        <ParentTaskLink task={task} />
      </> : <>
      {subtasks && <BlockedSubtasks subtasks={subtasks} bots={bots} />}
      <div className={cn('relative flex min-h-5 items-center gap-1', sortable && 'pe-11')}>
        <CardTaskChip task={task} bot={bot} />
        {compact && <Link to="/p/$pid/task/$tid" ref={taskLink} params={{pid: task.projectId, tid: task.id}}
          className="min-h-0! min-w-0 flex-1 text-[15px] font-semibold [overflow-wrap:anywhere]">{task.title}</Link>}
        {!compact && run && <>
          {bot && <CardBotChip bot={bot} completed={task.state === 'done'} />}
          <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-info tabular-nums">
            <Zap className="size-3.5 shrink-0" aria-hidden />运行中 ({run.attempt}/{run.total})
          </span>
        </>}
        {!compact && !summary && task.state === 'verifying' && <TaskStateBadge state={task.state} />}
        {task.kind !== 'dev' && <Pill tone="neutral">{taskKindLabel(task.kind)}</Pill>}
        {summary && <ParentStatus summary={summary} />}
        {sortable && (
          <button
            type="button"
            data-drag-handle
            data-task-id={task.id}
            data-lane={laneKey}
            data-holding={holding ? 'true' : undefined}
            aria-label={t('board.dragAria', { title: task.title })}
            aria-describedby="board-keyboard-help"
            onKeyDown={onHandleKeyDown}
            onBlur={onHandleBlur}
            className="board-btn board-handle absolute -end-1 -top-1.5 z-10 inline-flex cursor-grab items-center justify-center rounded-[calc(var(--radius)*0.8)] p-1 text-muted-foreground select-none outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <GripVertical className="size-4 shrink-0" aria-hidden />
          </button>
        )}
      </div>

      {compact ? <>
        {/* Parent tasks are containers: no assignee or branch, their fold below carries the progress. */}
        {task.kind !== 'parent' && (
          <p data-assignment className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            <span className="min-w-0 truncate" title={push.branch ?? undefined}>
              {pm && <span className="me-1 inline-flex align-text-bottom"><MemberAvatar bot={pm} size={16} /></span>}
              {pm?.name ?? 'PM'} → {bot && <span className="me-1 inline-flex align-text-bottom"><MemberAvatar bot={bot} completed={task.state === 'done'} size={16} /></span>}
              {bot?.name ?? '待分派'} · {push.branch || '分支未知'}
            </span>
            {push.status === 'unpushed' && (
              <Pill data-push-status="unpushed" tone="warning" className="h-auto shrink-0 py-0.5">{t('task.push.unpushed')}</Pill>
            )}
          </p>
        )}
      </> : <>
      <div className={cn('flex min-w-0 items-start gap-1.5', sortable && (task.labels?.length ? 'pe-7' : 'pe-10'))}>
        <h4 className="min-w-0 flex-1 text-[15px] leading-[1.4] font-semibold text-balance [overflow-wrap:anywhere]">
          <Link
            to="/p/$pid/task/$tid"
            ref={taskLink}
            params={{ pid: task.projectId, tid: task.id }}
            className="rounded-sm text-foreground outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {task.title}
          </Link>
        </h4>
        {task.labels?.length ? <div className="min-w-0 max-w-[60%]"><CardLabels labels={task.labels} /></div> : null}
      </div>

      {detailText && (
        <p className="truncate text-[13px] text-muted-foreground" title={detailText}>{detailText}</p>
      )}
      {!run && bot && (
        <p data-assignment className="flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground">
          {pm ? <CardBotChip bot={pm} /> : <span>PM</span>}
          <span aria-label="派给">→</span>
          <CardBotChip bot={bot} completed={task.state === 'done'} />
        </p>
      )}

      {(push.branch || push.status === 'unpushed') && (
        <div data-task-branch className="flex min-w-0 flex-wrap items-center gap-1.5">
          {push.branch && <BranchLabel branch={push.branch} title={t('task.branch')} className="min-w-0 max-w-full" />}
          {push.status === 'unpushed' && (
            <Pill data-push-status="unpushed" tone="warning" className="h-auto py-0.5">
              {t('task.push.unpushed')}
            </Pill>
          )}
        </div>
      )}

      {task.parkedReason && !task.queueWait && (
        <p className="flex items-start gap-1 text-xs text-warning [overflow-wrap:anywhere]">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2 min-w-0 flex-1">{blockedReason(task)}</span>
        </p>
      )}

      {checked.length > 0 && <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {checked.every(c => c.status === 'pass') ? <CircleCheck className="size-3.5 text-success" /> : <CircleAlert className="size-3.5 text-warning" />}{checked.filter(c => c.status === 'pass').length}/{task.criteria.length} 检查通过
      </p>}
      {run && <div className="flex items-center gap-2 text-xs text-muted-foreground">
        进行中<progress aria-label="运行进度" value={run.percent} max={100} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-muted-foreground/30 [&::-webkit-progress-value]:bg-info" />{run.percent}%
      </div>}
      {!dependencyError && (task.queueRank || task.queueWait || task.waiting) && (
        <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2 min-w-0 flex-1">{cardQueueText(task)}</span>
        </p>
      )}

      </>}
      <ParentTaskLink task={task} />
      {subtasks?.length && !visibleChildren?.length ? <SubtaskProgressLine subtasks={subtasks} /> : visibleChildren && visibleChildren.length > 0 && (
        <SubtaskFold
          parent={task}
          progressTasks={subtasks}
          subtasks={visibleChildren}
          bots={bots}
          searchQuery={searchQuery}
          matchedSubtaskIds={matchedSubtaskIds}
        />
      )}

      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
        {summary ? <ParentLevels summary={summary} /> : <TaskLevels task={task} />}
        {!summary && (task.queueWait === 'quota' || task.quotaTarget) && <Pill tone="warning" icon={AlertTriangle}>额度受限</Pill>}
        {compact && <CardLabels labels={task.labels} />}
        {(compact || dependencyError) && reason && (
          <button type="button" aria-expanded={reasonOpen} onClick={() => setReasonOpen(open => !open)}
            className={cn('relative inline-flex min-h-0! items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs leading-4 after:absolute after:inset-x-0 after:-inset-y-2.5',
              blocked || dependencyError ? 'border-warning/40 bg-warning/10 text-warning' : 'text-muted-foreground hover:bg-muted')}>
            {dependencyError ? '依赖异常' : blocked ? '阻塞原因' : '排队原因'}
            <ChevronDown className={cn('size-3.5', reasonOpen && 'rotate-180')}/>
          </button>
        )}
        {compact && hasProblem(task) && !blocked && !task.queueWait && <Pill tone="warning">失败或阻塞</Pill>}
        {compact && pinned ? (
          <span className="inline-flex w-full items-center gap-1 text-xs font-medium text-primary">
            <Pin className="size-3.5" aria-hidden />置顶
          </span>
        ) : sortable && (
        <button
          type="button"
          data-pin-button
          aria-label={t('board.pinAria', { title: task.title })}
          onClick={(e) => onPin(e.currentTarget)}
          className="board-btn ms-auto inline-flex max-[769px]:min-h-0! max-[769px]:p-0 max-[769px]:relative max-[769px]:after:absolute max-[769px]:after:inset-x-0 max-[769px]:after:-inset-y-3 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[calc(var(--radius)*0.8)] px-2 py-1 text-[13px] font-medium text-muted-foreground select-none outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Pin className="size-4 shrink-0" aria-hidden />
          <span>{t('board.pin')}</span>
        </button>
        )}
      </div>
      {(compact || dependencyError) && reasonOpen && reason && <p className={cn('mt-2 text-[13px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]', dependencyError && 'whitespace-pre-wrap')}>{reason}</p>}
      {(!compact || reasonOpen || !reason) && !summary && blocked && task.runLimit && <Button variant="outline" className="max-[769px]:relative max-[769px]:after:absolute max-[769px]:after:inset-x-0 max-[769px]:after:-inset-y-1.5 max-[769px]:self-end max-[769px]:min-h-8! max-[769px]:text-xs border-warning/40 bg-warning/10 text-warning hover:bg-warning/20 dark:border-warning/40 dark:bg-warning/10 dark:hover:bg-warning/20 [@media(pointer:coarse)]:min-h-11" disabled={action.isPending} onClick={() => action.mutate({ taskId: task.id, action: 'retry' })}>
        再给 2 次机会
      </Button>}
      {action.isError && <p role="alert" className="text-xs text-destructive">重新排队失败，请检查连接后重试</p>}
      {!compact && run && <TraceButton taskId={task.id} output={run.trace} />}
      {!compact && !summary && task.state === 'done' && <Pill tone="success" className="w-fit">已合并</Pill>}
      </>}
    </li>
  )
}

export function CriteriaList({ criteria }: { criteria: Criterion[] }) {
  const { t } = useTranslation()
  return (
    <ol className="space-y-3 rounded-xl border bg-card p-4">
      {criteria.map((c) => (
        <li key={c.id} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-baseline gap-x-2">
          <span className="font-mono text-xs text-muted-foreground">{c.id}</span>
          <div className="min-w-0">
            <p className="text-[15px] text-pretty">{c.text}</p>
            {c.autoGenerated && <p className="mt-0.5 text-xs text-muted-foreground">{t('task.autoGenerated')}</p>}
          </div>
          {c.status === 'pass' ? (
            <span className="inline-flex items-center gap-1 self-center text-xs text-muted-foreground">
              <Check className="size-3.5" aria-hidden />
              {t('check.pass')}
            </span>
          ) : (
            c.status && <Pill tone={checkTone[c.status]} className="self-center">{t(`check.${c.status}`)}</Pill>
          )}
        </li>
      ))}
    </ol>
  )
}

/** A bot's name as shown on records; deleted bots keep their name with a marker. */
export function botLabel(bot: Bot) {
  return bot.deleted ? `${bot.name}（已删除）` : bot.name
}

function BranchMiddleTruncate({ value }: { value: string }) {
  if (value.length < 12) {
    return <span className="min-w-0 truncate">{value}</span>
  }
  return (
    <span className="flex min-w-0 max-w-full">
      <span className="min-w-[3ch] flex-[0_1_auto] truncate">{value.slice(0, -7)}</span>
      <span className="flex-none whitespace-nowrap">{value.slice(-7)}</span>
    </span>
  )
}

export function BranchLabel({ branch, title, className }: { branch: string; title?: string; className?: string }) {
  return (
    <span
      data-branch-name={branch}
      className={cn('inline-flex min-w-0 max-w-full items-center gap-1 font-mono text-xs text-muted-foreground select-text', className)}
      title={title ? `${title}: ${branch}` : branch}
    >
      <GitBranch className="size-3.5 shrink-0" aria-hidden />
      <BranchMiddleTruncate value={branch} />
    </span>
  )
}
