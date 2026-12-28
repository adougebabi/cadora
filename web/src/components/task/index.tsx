import { motionStaggerLimit, staggerItem } from '@/lib/motion'
import { ReorderSheet } from './reorder-sheet'
import { MotionFold } from '@/components/common/motion-fold'
import { Chip, ChipButton } from '@/components/ui/chip'
import { Tabs } from '@/components/ui/tabs'
import { collectLimitedEngineImpacts } from '@/lib/engine-impact'
import { BotSlots } from '@/components/space/bot-slots'
import { countProjectWorkers, projectRuns, projectSlots, useSlotSnapshot } from '@/lib/slots'
import { BoardEngineLimitNotice } from '@/components/engine-limit'
import { MemberAvatar } from '@/components/bot/avatar'
import type { BoardFilters } from '@/router'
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
  GitBranch,
  CheckCircle2,
  GitMerge,
  GripVertical,
  Zap,
  Tag,
  ListOrdered,
  ListTree,
  Pin,
  PlayCircle,
  Search,
  Repeat,
  type LucideIcon,
  CircleDashed,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Action, Badge, Card, Control, EmptyState, Field, FormOverlay, ListRow, SwitchField } from '@/components/patterns'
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
  mergeQueuePositions,
  sortByQueue,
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
import { SubHeaderBar } from '@/components/layout/sub-header-bar'
import { ScrollHeader } from '@/components/layout/scroll-header'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { TaskChip } from '@/components/chat/thinking'
import { MentionChip } from '@/components/chat/references'
import { shortWaitReason } from '@/lib/wait-reason'
import { stageBotId, stageLabel } from '@/lib/stage-bot'
import { useSpaces, useMoveTask } from '@/lib/queries'
import type { Bot, Criterion, Task } from '@/lib/types'
import './board.css'
import { createPortal } from 'react-dom'
import { useViewHeaderSlot } from '@/components/layout/view-header-slot'

const LANE_META: Record<BoardLaneKey, { icon: LucideIcon; iconClass: string; skeletonCount: number }> = {
  todo: { icon: ListOrdered, iconClass: 'text-warning-ink', skeletonCount: 3 },
  doing: { icon: PlayCircle, iconClass: 'text-running-ink', skeletonCount: 2 },
  verify: { icon: ClipboardCheck, iconClass: 'text-info', skeletonCount: 1 },
  merge: { icon: GitMerge, iconClass: 'text-muted-foreground', skeletonCount: 2 },
  canceled: { icon: CircleX, iconClass: 'text-muted-foreground', skeletonCount: 1 },
  done: { icon: CheckCircle2, iconClass: 'text-success-ink', skeletonCount: 1 },
}

const defaultLanes = visibleBoardLanes(DEFAULT_BOARD_LANE_VISIBILITY)
const BOARD_ROW_BASE = 'flex flex-1 items-start gap-2.5 overflow-x-auto overscroll-x-contain snap-x snap-mandatory scroll-px-3 p-3 lg:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden @min-[36rem]:grid @min-[36rem]:snap-none @min-[36rem]:items-stretch @min-[36rem]:grid-cols-2'
const BOARD_ROW_BY_COUNT: Record<number, string> = {
  2: `${BOARD_ROW_BASE} @min-[36rem]:overflow-x-visible @min-[56rem]:grid-cols-2`,
  3: `${BOARD_ROW_BASE} @min-[36rem]:overflow-x-visible @min-[56rem]:grid-cols-3`,
  4: `${BOARD_ROW_BASE} @min-[36rem]:overflow-x-visible @min-[56rem]:grid-cols-4`,
  5: `${BOARD_ROW_BASE} @min-[56rem]:grid-cols-[repeat(5,minmax(12rem,1fr))]`,
  7: `${BOARD_ROW_BASE} @min-[56rem]:grid-cols-[repeat(7,minmax(12rem,1fr))]`,
  6: `${BOARD_ROW_BASE} @min-[56rem]:grid-cols-[repeat(6,minmax(12rem,1fr))]`,
}
const BOARD_ROW = BOARD_ROW_BY_COUNT[defaultLanes.length]
// Cadora Iris: lanes are inset surfaces without a frame; cards sit on them.
const BOARD_LANE = 'flex w-full min-w-0 shrink-0 snap-start snap-always flex-col gap-(--ui-space-8) rounded-(--ui-radius-card) bg-(--ui-surface-3) p-(--ui-space-12)'
const BOARD_WRAP = '@container flex min-h-full w-full flex-col pb-safe'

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
  const inset = scroller ? Number.parseFloat(getComputedStyle(scroller).scrollPaddingBlockStart) || 0 : 0
  const topBound = vRect.top + inset
  const bottomBound = vRect.bottom - 8
  const hScroller = boardEl?.querySelector<HTMLElement>('[data-testid="kanban-board"]')
  const hRect = hScroller ? hScroller.getBoundingClientRect() : vRect
  const visibleV = rect.top >= topBound && rect.bottom <= bottomBound
  const visibleH = rect.left >= hRect.left && rect.right <= hRect.right
  if (!visibleV || !visibleH) {
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
}

export function TaskLevels({ task, plain }: { task: Task; plain?: boolean }) {
  const { t } = useTranslation()
  const priority = normalizePriority(task.priority)
  const size = normalizeSize(task.size)
  // In a sentence of facts (the task heading) the levels read as text; high priority keeps its warning ink.
  if (plain) return (
    <span className="contents" aria-label={t('board.tagsAria')}>
      <span aria-hidden>·</span>
      <span data-tag="priority" data-priority={priority} className={priority === 'high' ? 'text-warning-ink' : undefined}>{t(`board.priority.${priority}`)}</span>
      <span aria-hidden>·</span>
      <span data-tag="difficulty" data-size={size}>{t(`board.difficulty.${size}`)}</span>
    </span>
  )
  return (
    <span className="flex flex-wrap items-center gap-1" aria-label={t('board.tagsAria')}>
      <Pill data-tag="priority" data-priority={priority} tone={priority === 'high' ? 'warning' : 'neutral'} icon={ChevronUp}>
        {t(`board.priority.${priority}`)}
      </Pill>
      <Pill data-tag="difficulty" data-size={size} tone="neutral" icon={Diamond}>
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
    <span data-parent-levels className="flex flex-wrap gap-x-2 gap-y-1 text-(length:--ui-text-detail) text-muted-foreground tabular-nums">
      {highest ? (
        <>
          <span>{t('parentSummary.priority', { level: t(`parentSummary.level.${highest}`) })}</span>
          <span>{t('parentSummary.difficulty', counts)}</span>
        </>
      ) : t('parentSummary.empty')}
    </span>
  )
}

/** Plain-language cause plus next step for a card that needs a person (parked, paused, awaiting confirmation). */
function interventionNotice(task: Task, reason: string): { reason: string; hint: string } {
  if (task.state === 'parked' && task.runLimit) return { reason: `已达 ${task.runLimit} 次重试上限，需人工处理`, hint: '增加重试机会后可重新排队' }
  if (task.state === 'awaiting_approval') {
    if (task.kind === 'design') return { reason: '原型已完成，需人工确认', hint: '确认原型后才会进入开发' }
    if (task.kind === 'plan') return { reason: '技术方案已完成，需人工确认', hint: '确认方案后才会拆出开发任务' }
    return { reason: '已完成当前步骤，需人工确认', hint: '确认后继续派工' }
  }
  if (task.state === 'paused') return { reason: reason ? `已暂停：${reason}` : '已暂停，需人工恢复', hint: '恢复运行后重新排队' }
  return { reason: reason || '已停下，需人工处理', hint: '处理后可重新排队' }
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
    <div data-blocked-subtasks className={cn('min-w-0 text-(length:--ui-text-detail) font-medium text-warning-ink tabular-nums', className)}>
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
      data-task-open-area
      className="grid cursor-pointer gap-2"
    >
      <div className="flex items-center gap-2">
        <CardTaskChip task={task} bot={bot} />
        {task.kind !== 'dev' && <Badge tone="neutral">{taskKindLabel(task.kind)}</Badge>}
        <span className="flex-1" />
        <TimeAgo at={task.updatedAt} />
      </div>
      <p className="min-w-0 truncate font-medium">
        <Link
          ref={titleLink}
          to="/p/$pid/task/$tid"
          params={{ pid: task.projectId, tid: task.id }}
          className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {task.title}
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-1">
        {summary ? <ParentStatus summary={summary} /> : <TaskStateBadge state={displayState(task)} />}
        {summary && <ParentLevels summary={summary} />}
        {bot && (
          <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <CardBotChip bot={bot} completed={task.state === 'done'} /> {task.engineKey === 'api' ? task.instanceName ?? '未知实例' : bot.engine}
          </span>
        )}
        {push.branch && <BranchLabel branch={push.branch} title={t('task.branch')} />}
        {push.status === 'unpushed' && (
          <Badge data-push-status="unpushed" data-pill="warning" tone="warning">
            {t('task.push.unpushed')}
          </Badge>
        )}
        {task.targetBranch && task.targetBranch !== push.branch && <BranchLabel branch={task.targetBranch} title={t('task.targetBranch')} />}
        {task.reworkCount > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-warning-ink">
            <Repeat className="size-3" />
            {t('task.rework', { count: task.reworkCount })}
          </span>
        )}
      </div>
      {task.parkedReason && !task.queueWait && (
        <p className="flex items-start gap-1.5 text-(length:--ui-text-detail) text-warning-ink">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{blockedReason(task)}</span>
        </p>
      )}
      {(task.queueRank || task.queueWait || task.waiting) && (
        <p className="flex items-start gap-1.5 text-(length:--ui-text-detail) text-muted-foreground tabular-nums">
          <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{cardQueueText(task)}</span>
        </p>
      )}
    </div>
  )
  return (
    <Card
      width="compact"
      data-search-match={searchMatched ? 'true' : undefined}
      className={cn(
        searchMatched && 'ring-1 ring-primary/35',
        className,
      )}
    >
      {subtasks && <BlockedSubtasks subtasks={subtasks} bots={bots} />}
      {detail}
      <ParentTaskLink task={task} />
      {subtasks && subtasks.length > 0 && (
        <SubtaskFold
          parent={task}
          subtasks={subtasks}
          bots={bots}
          searchQuery={searchQuery}
          matchedSubtaskIds={matchedSubtaskIds}
        />
      )}
    </Card>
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
    return <span className="flex items-center gap-1.5 text-(length:--ui-text-detail) text-muted-foreground"><ListTree className="size-4" aria-hidden />{subtasks.length} 个子任务均已取消</span>
  }
  const Icon = allDone ? CircleCheck : ListTree
  return (
    <span
      data-subtask-progress={`${p.done}/${p.total}`}
      data-all-done={allDone ? 'true' : undefined}
      className={cn('flex min-w-0 items-center gap-1.5 text-(length:--ui-text-detail) tabular-nums', allDone ? 'text-success-ink' : 'text-muted-foreground', className)}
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

function TaskFoldChevron({ open, className }: { open: boolean; className?: string }) {
  return <ChevronDown className={cn('size-4 shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-180', className)} aria-hidden />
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
      <Action
        variant="ghost"
        size="compact"
        data-subtask-toggle
        aria-expanded={open}
        aria-controls={listId}
        onClick={toggle}
        className="w-full"
      >
        <SubtaskProgressLine subtasks={progressTasks ?? subtasks} />
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
          {open ? t('subtask.collapse') : t('subtask.expand')}
          <TaskFoldChevron open={open} />
        </span>
      </Action>
      <MotionFold className="board-fold" open={open}>
          <ul id={listId} data-subtask-list={parent.id} aria-label={t('subtask.listAria', { id: parent.id })} className="grid gap-2 px-1.5 pt-1.5 lg:gap-0.5 lg:pt-0.5">
            {subtasks.map(sub => {
              const blocked = isBlockedSubtask(sub)
              const canceled = sub.state === 'canceled'
              const matched = !!searchQuery && !!matchedSubtaskIds?.has(sub.id)
              const reason = canceled ? '' : blocked ? blockedReason(sub) || t(`taskState.${displayState(sub)}`) : cardQueueText(sub)
              return (
                <ListRow
                  as="li"
                  key={sub.id}
                  data-subtask-id={sub.id}
                  data-search-match={matched ? 'true' : undefined}
                  className={cn(
                    matched && 'ring-1 ring-inset ring-primary/45',
                  )}
                >
                  <div className="flex w-full min-w-0 items-center gap-1">
                  <CardTaskChip task={sub} bot={bots.find(b => b.id === sub.botId)} />
                  <Link
                    to="/p/$pid/task/$tid"
                    params={{ pid: sub.projectId, tid: sub.id }}
                    className="board-btn flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1">
                      <span className={cn('min-w-0 truncate text-(length:--ui-text-detail)', sub.state === 'done' || sub.state === 'canceled' ? 'text-muted-foreground' : 'text-foreground')}>
                        {sub.title}
                      </span>
                      {sub.queueWait === 'dependency_error' ? <Badge tone="warning">依赖异常</Badge> : reason && (
                        <span className={cn('min-w-[min(40%,2.25em)] shrink-[999] truncate text-xs tabular-nums', blocked ? 'font-medium text-warning-ink' : 'text-muted-foreground')}>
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
                </ListRow>
              )
            })}
          </ul>
      </MotionFold>
    </div>
  )
}

const statusFilters: readonly {
  key: BoardStatusFilterKey
  label: string
  icon: LucideIcon | null
}[] = [
  { key: 'all', label: '全部', icon: null },
  { key: 'intervention', label: '需人工介入', icon: AlertTriangle },
  { key: 'running', label: '运行中', icon: Zap },
]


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
        render={<ChipButton aria-haspopup="menu" pressed={Boolean(current)} className="max-w-[11rem]" />}
        data-testid="label-filter-button"
        aria-label={t('board.filterAria', { label: current ?? t('labels.all') })}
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

const ANY_LABEL = '\u0000any'

/** Cadora Iris B 05 筛选任务: the phone board's filters as one sheet, applied together. */
function BoardFilterSheet({ open, onOpenChange, query, filter, label, labels, counts, runningCount, showDone, onToggleDone, onApply }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  query: string
  filter: BoardStatusFilterKey
  label?: string
  labels: string[]
  counts: BoardCounts
  runningCount?: number
  showDone: boolean
  onToggleDone: () => void
  onApply: (next: { q: string; status: BoardStatusFilterKey; label?: string }) => void
}) {
  const [q, setQ] = useState(query)
  const [status, setStatus] = useState(filter)
  const [tag, setTag] = useState(label ?? '')
  const [done, setDone] = useState(showDone)
  const choices = distinctLabels(label ? [...labels, label] : labels)
  const reset = (next: boolean) => {
    if (next) { setQ(query); setStatus(filter); setTag(label ?? ''); setDone(showDone) }
    onOpenChange(next)
  }
  return (
    <FormOverlay mode="sheet" open={open} onOpenChange={reset} title="筛选任务"
      footer={<>
        <Action variant="secondary" size="responsive" onClick={() => { setQ(''); setStatus('all'); setTag(''); setDone(false) }}>重置</Action>
        <Action variant="primary" size="responsive" data-testid="board-filter-apply" onClick={() => {
          onApply({ q: q.trim(), status, label: choices.find(c => labelKey(c) === labelKey(tag)) })
          if (done !== showDone) onToggleDone()
          onOpenChange(false)
        }}>应用筛选</Action>
      </>}>
      <div role="toolbar" aria-label="筛选看板" aria-orientation="vertical" data-testid="mobile-filter-toolbar" className="grid gap-(--ui-space-20)">
        <Field id="board-search" label="搜索">
          <Control kind="input" type="search" placeholder="任务、负责人或标签" value={q} onChange={e => setQ(e.target.value)} />
        </Field>
        <section className="grid gap-(--ui-space-12)">
          <h3 className="text-(length:--ui-text-2) font-bold text-(--ui-ink-1)">任务状态</h3>
          <Chip label="任务状态" className="iris-seg" value={status} onChange={setStatus}
            items={statusFilters.map(({ key, label }) => ({ value: key, label: <>{label}<span className="sr-only"> {key === 'running' ? runningLabel(runningCount) : statusFilterCount(counts, key)}</span></>, dataAttributes: { 'data-status-filter': key } }))} />
        </section>
        {choices.length > 0 && (
          <section className="grid gap-(--ui-space-12)">
            <h3 className="text-(length:--ui-text-2) font-bold text-(--ui-ink-1)">标签</h3>
            <Chip label="标签" className="iris-seg" value={tag ? labelKey(tag) : ANY_LABEL} onChange={v => setTag(v === ANY_LABEL ? '' : v)}
              items={[{ value: ANY_LABEL, label: '不限' }, ...choices.slice(0, 3).map(c => ({ value: labelKey(c), label: c }))]} />
          </section>
        )}
        <SwitchField id="board-show-done" label="显示已完成的列" checked={done} onCheckedChange={setDone} />
      </div>
    </FormOverlay>
  )
}

/** The 运行中 chip counts real runs, so it matches the space page; unknown stays 「未知」, never 0. */
const runningLabel = (count?: number) => count ?? '未知'

function BoardHeader({
  headerAction,
  runningCount,
  counts = EMPTY_BOARD_COUNTS,
  filter = 'all',
  onFilter,
  query = '',
  onQuery,
  labelFilter,
  limitNotice,
}: {
  headerAction?: ReactNode
  /** Real runs occupying slots (same source as the space page); undefined when unknown. */
  runningCount?: number
  counts?: BoardCounts
  filter?: BoardStatusFilterKey
  onFilter?: (value: BoardStatusFilterKey) => void
  query?: string
  onQuery?: (value: string) => void
  laneProblems?: Record<ToggleableLaneKey, number>
  laneVisibility?: BoardLaneVisibility
  onToggleLane?: (lane: ToggleableLaneKey) => void
  labelFilter?: ReactNode
  limitNotice?: ReactNode
}) {
  // Keep the primary action at the end as the toolbar wraps.
  // Narrow boards wrap controls naturally without horizontal overflow or layout shift when the limit hint disappears.
  const slot = useViewHeaderSlot()
  const toolbar = (
      <SubHeaderBar pinned={false} role="toolbar" aria-label="看板操作" data-testid="board-toolbar" className="board-toolbar board-iris-toolbar" data-in-view-header={slot ? '' : undefined}>
        <div role="group" aria-label="筛选任务" data-testid="status-filters" className="board-iris-tabs">
          {statusFilters.map(({ key, label }) => (
            <button type="button" key={label} data-status-filter={key} aria-pressed={filter === key} disabled={!onFilter} onClick={() => onFilter?.(key)}>
              {/* The running count can turn into 未知 (two characters wide): keep that room so the tab does not move. */}
              {label} <span data-testid={`status-filter-count-${key}`} className={cn('tabular-nums', key === 'running' && 'inline-block min-w-[2em] text-start')}>
                {key === 'running' ? runningLabel(runningCount) : statusFilterCount(counts, key)}
              </span>
            </button>
          ))}
        </div>
        <label className="board-iris-search">
          <Search aria-hidden />
          <Control kind="input" id="board-search" aria-label="筛选任务、负责人或标签" type="search" placeholder={slot ? "任务、负责人或标签" : "搜索任务"} value={query} disabled={!onQuery} onChange={e => onQuery?.(e.target.value)} />
        </label>
        <span className="board-iris-filter">{labelFilter ?? <span className="inline-flex items-center gap-2.5"><ListFilter aria-hidden />筛选</span>}</span>
        {headerAction && <div className="board-iris-action">{headerAction}</div>}
      </SubHeaderBar>
  )
  // PC: the toolbar joins the 48px view header (Cadora Work Views W04); the limit notice stays on the board.
  if (slot) return <>{createPortal(toolbar, slot)}{limitNotice && <div className="board-iris-head"><div className="board-iris-alert">{limitNotice}</div></div>}</>
  return (
    <div className="board-iris-head">
      {toolbar}
      {limitNotice && <div className="board-iris-alert">{limitNotice}</div>}
    </div>
  )
}

function InterventionList({ tasks, bots, onClear }: { tasks: Task[]; bots: Bot[]; onClear: () => void }) {
  return (
    <section aria-label="需人工介入" data-intervention-list="" className="board-attention">
      <header>
        <h3>需人工介入</h3>
        <button type="button" onClick={onClear}>回到全部任务<ChevronRight aria-hidden /></button>
      </header>
      {tasks.length ? <ul>
        {tasks.map(task => {
          const bot = bots.find(b => b.id === (task.runBotId ?? task.botId))
          const word = task.state === 'awaiting_approval' ? '待确认' : task.state === 'awaiting_merge' ? '待合并' : task.runLimit ? '待决定' : '待处理'
          const reason = interventionNotice(task, (task.parkedReason ? blockedReason(task) : '') || cardQueueText(task) || task.queueReason || '').reason
          return <li key={task.id} data-task-id={task.id}>
            <Link to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.id }}>
              {bot ? <MemberAvatar bot={bot} size={32} /> : <CircleDashed className="size-6 text-(--ui-ink-3)" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className="board-attention-title"><span className="board-attention-id">{task.id}</span>{task.title}</span>
                {reason && <span className="board-attention-reason">{reason}</span>}
              </span>
              <span className="board-attention-state">{word}</span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-(--ui-ink-3)" />
            </Link>
          </li>
        })}
      </ul> : <p className="board-attention-empty">现在没有需要你处理的任务。</p>}
    </section>
  )
}

/** Cadora Iris 「其他状态」: the lanes kept off the board, as rows under 验收中 that open them. */
function OtherLanes({ counts, visibility, onToggle, renderLane }: { counts: BoardCounts; visibility: BoardLaneVisibility; onToggle: (lane: ToggleableLaneKey) => void; renderLane?: (lane: ToggleableLaneKey) => ReactNode }) {
  const { t } = useTranslation()
  return (
    <section aria-label="其他状态" className="board-other" data-testid="lane-toggles">
      <h4>其他状态</h4>
      <ul>
        {TOGGLEABLE_LANES.map(lane => (
          <li key={lane}>
            <button type="button" data-testid={`toggle-${lane}-lane`} data-lane-toggle={lane} aria-expanded={visibility[lane]}
              aria-controls={visibility[lane] ? `lane-${lane}-section` : undefined} onClick={() => onToggle(lane)}>
              <span>{t(`board.${lane}`)}</span>
              <span className="tabular-nums" data-testid={`lane-toggle-count-${lane}`}>{counts.lanes[lane]}</span>
              {visibility[lane] ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
            </button>
            {visibility[lane] && renderLane?.(lane)}
          </li>
        ))}
      </ul>
    </section>
  )
}

const mainTabs = ['todo', 'doing', 'verify'] as const
type MobileTab = BoardLaneKey
const tabTitles = {
  todo: '待办', doing: '进行中', verify: '验收中', merge: '合并中', done: '已完成', canceled: '已取消',
}
const emptyHints = {
  todo: '新建的待办任务会显示在这里。', doing: '开发或调查开始后，任务会显示在这里。',
  verify: '任务进入验收阶段后会显示在这里。',
  merge: '等待合并和正在合并的任务会显示在这里。', done: '任务完成后会显示在这里。', canceled: '任务取消后会显示在这里。',
}

function hasProblem(task: Task) {
  if (task.state === 'canceled') return false
  return !!task.parkedReason || !!task.queueWait || /失败|阻塞|blocked|failed/i.test(task.waiting ?? '') ||
    task.criteria.some(c => c.status === 'fail' || c.status === 'error') ||
    task.flags.some(flag => /失败|阻塞|blocked|failed/i.test(flag))
}

function LaneSwitcher({ tabs, counts, active, onSelect, subtasks, showCanceled, onToggleCanceled, limitNotice, extra }: {
  extra?: ReactNode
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
  return (
    <div data-lane-switcher className="px-2 py-1">
      <div className="flex items-center gap-1">
        <Tabs<MobileTab>
          size="compact"
          label="任务队列"
          data-testid="lane-switcher"
          className="min-w-0"
          value={active}
          items={mainTabs.map(key => ({
            value: key,
            id: `mobile-lane-tab-${key}`,
            'aria-controls': 'mobile-lane',
            dataAttributes: { 'data-lane-tab': key },
            label: <>{key === 'verify' ? '验收' : tabTitles[key]} <span data-testid={`lane-tab-count-${key}`}>{counts.lanes[key]}</span></>,
          }))}
          onChange={onSelect}
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            data-testid="mobile-more-lanes"
            render={<button type="button" className="board-m-more" aria-pressed={moreActive} />}
          >
            更多
            {problems > 0 && <span className="sr-only" aria-live="polite">{problems} 项失败或阻塞</span>}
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
        {extra}
      </div>
      {limitNotice && (
        <div data-testid="mobile-limit-row" className="board-iris-alert">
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
  const title = t(`board.${laneKey}`)
  return (
    <header className="board-lane-head">
      <h3 id={`lane-${laneKey}`}>
        {title}
        {count !== undefined && (
          <span data-testid={`lane-count-${laneKey}`} aria-label={t('board.laneCount', { count })} className="tabular-nums">{count}</span>
        )}
      </h3>
      {sortable && laneKey === 'todo' && <ArrowUpDown aria-label={t('board.sortable')} className="size-(--ui-icon-md) text-(--ui-ink-2)" />}
    </header>
  )
}

export function TaskBoardSkeleton({ desktop, headerAction }: { desktop: boolean; headerAction?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className={BOARD_WRAP} aria-busy="true">
      {desktop && <BoardHeader headerAction={headerAction} />}
      <div className={BOARD_ROW} aria-label={t('board.ariaLabel')}>
        {(desktop ? defaultLanes : defaultLanes.slice(0, 1)).map((lane) => (
          <section
            key={lane.key}
            data-lane={lane.key}
            aria-labelledby={`lane-${lane.key}`}
            className={BOARD_LANE}
          >
            <LaneHeader laneKey={lane.key} sortable={lane.sortable} />
            <ul className="board-card-list grid content-start" aria-hidden="true">
              {Array.from({ length: LANE_META[lane.key].skeletonCount }, (_, idx) => (
                <Card key={idx} width="compact" render={<li />}>
                  <div className="flex min-h-5 items-center">
                    <Skeleton className="w-10" />
                  </div>
                  <Skeleton className="w-2/3" />
                  <Skeleton className="w-1/2" />
                  <div className="mt-1 flex min-h-11 items-center justify-between gap-2 md:min-h-8">
                    <div className="flex items-center gap-1.5">
                      <Skeleton className="w-16 rounded-full" />
                      <Skeleton className="w-14 rounded-full" />
                    </div>
                    <Skeleton className="w-10" />
                  </div>
                </Card>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

export function TaskBoardError({ desktop, onRetry, headerAction }: { desktop: boolean; onRetry: () => void; headerAction?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className={BOARD_WRAP} role="alert">
      {desktop && <BoardHeader headerAction={headerAction} />}
      <div className={BOARD_ROW} aria-label={t('board.ariaLabel')}>
        {(desktop ? defaultLanes : defaultLanes.slice(0, 1)).map((lane) => {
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
                <h4 className="text-(length:--ui-text-chat) leading-[1.3] font-semibold text-balance">
                  {t('board.errorTitle', { lane: laneTitle })}
                </h4>
                <p className="text-(length:--ui-text-detail) text-muted-foreground text-pretty">{t('board.errorDetail')}</p>
                <Action variant="secondary" size="responsive" onClick={onRetry}>
                  {t('board.retry')}
                </Action>
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

const EMPTY_BOTS: Bot[] = []

export function TaskBoard({
  projectId,
  mergeSpaceIds,
  tasks,
  bots: botRecords,
  toolbar,
  onToolbarChange,
  headerAction,
  emptyAction,
  filters,
  onFiltersChange,
}: {
  projectId: string
  mergeSpaceIds?: string[]
  tasks: Task[]
  bots?: Bot[]
  toolbar?: 'search' | 'filter'
  onToolbarChange?: (next?: 'search' | 'filter') => void
  headerAction?: ReactNode
  emptyAction?: ReactNode
  filters?: BoardFilters
  onFiltersChange: (patch: BoardFilters) => void
}) {
  const { t } = useTranslation()
  const bots = botRecords ?? EMPTY_BOTS
  const spaces = useSpaces()
  const limitedImpacts = useMemo(() => collectLimitedEngineImpacts(spaces.data, tasks), [spaces.data, tasks])
  const limitNotice = limitedImpacts.length > 0
    ? <BoardEngineLimitNotice impacts={limitedImpacts} bots={bots} />
    : null
  // Polled every 3 s so the running count drops back within seconds after a run ends.
  const slots = useSlotSnapshot()
  const runs = useMemo(() => projectRuns(slots.data, projectId), [slots.data, projectId])
  // mutate is stable; the mutation result object is not, and must not re-bind the drag listeners mid-drag.
  const { mutate: moveTask, canMove, isPending: orderPending, variables: orderChange } = useMoveTask(projectId)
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

  const { q: query = '', status: filter = 'all', label } = filters ?? {}
  const setQuery = (q: string) => onFiltersChange({ q: q || undefined })
  const setLabel = (label?: string) => onFiltersChange({ label })
  const setFilter = (status: BoardStatusFilterKey) => {
    onFiltersChange({ status: status === 'all' ? undefined : status })
    if (!desktop && status === 'running') setActiveTab('doing')
  }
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
  const mergeAll = useMemo(() => laneCards(labeled, 'merge'), [labeled])
  // Failed or blocked cards per folded lane, counted before search and status filters so a fold never hides them.
  const laneProblems = useMemo<Record<ToggleableLaneKey, number>>(() => {
    const problems = (list: Task[]) => list.filter(task => hasLaneProblem(task) || (subtasks.get(task.id) ?? []).some(isBlockedSubtask)).length
    return { merge: problems(mergeAll), done: 0, canceled: 0 }
  }, [mergeAll, subtasks])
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
    () => (filter === 'all' ? baseLanes : groupTasksByLane(searched.filter(filter === 'running'
      ? (task: Task) => !!runs?.some(run => run.taskId === task.id || subtasks.get(task.id)?.some(child => child.id === run.taskId))
      : needsIntervention))),
    [baseLanes, filter, searched, runs, subtasks],
  )
  const boardCounts = useMemo(
    () => computeBoardCounts(lanesMap, baseLanes),
    [lanesMap, baseLanes],
  )
  const [activeTab, setActiveTab] = useState<MobileTab>(() => filter === 'running' || lanesMap.doing.length > 0 ? 'doing' : 'todo')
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
      merge: laneVisibility.merge || lanesMap.merge.length > 0,
      done: laneVisibility.done || lanesMap.done.length > 0,
    }
  }, [searchState.active, laneVisibility, lanesMap.merge.length, lanesMap.done.length])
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
  const [entryOrder] = useState(() => new Map(
    displayedLanes.flatMap(lane => lanesMap[lane.key]).filter(task => !task.queueWait)
      .slice(0, motionStaggerLimit).map((task, index) => [task.id, index]),
  ))
  const [todoExpanded, setTodoExpanded] = useState(false)
  const boardRowClass = desktop ? BOARD_ROW_BY_COUNT[displayedLanes.filter(lane => !TOGGLEABLE_LANES.some(key => key === lane.key)).length] : 'min-w-0 flex-1 p-3'
  const activeCount = BOARD_LANES.reduce((n, l) => (l.key === 'done' || l.key === 'canceled' ? n : n + lanesMap[l.key].length), 0)
  const tasksRef = useRef(tasks)
  const lanesRef = useRef(lanesMap)
  useEffect(() => {
    tasksRef.current = tasks
    // Drag targets use the same positions as the cards shown on screen.
    lanesRef.current = lanesMap
  }, [tasks, lanesMap])

  const botOf = (id?: string) => bots.find((b) => b.id === id)
  // Cadora Work Views W15: on a narrow PC board, 需人工介入 reads as one list of what waits for him.
  const narrowPc = useIsDesktop('(max-width: 1279px)')
  const interventionList = desktop && narrowPc && filter === 'intervention'
    ? BOARD_LANES.flatMap(lane => lanesMap[lane.key]) : undefined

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

      if (commit && drag.valid && drag.targetIndex !== drag.originalIndex && canMove()) {
        const payload = computeMovePayload(tasksRef.current, drag.laneKey, drag.taskId, drag.targetIndex, lanesRef.current[drag.laneKey])
        const targetPos = drag.targetIndex + 1
        if (drag.kind === 'keyboard' && restoreFocus) {
          restoreFocusTaskIdRef.current = drag.taskId
        }
        moveTask(
          { taskId: drag.taskId, ...payload },
          {
            onSuccess: queue => {
              const sortedLane = mergeQueuePositions(tasksRef.current, queue)
                .filter(task => laneOf(task) === drag.laneKey && !task.queueWait && task.kind !== 'parent')
                .sort(sortByQueue)
              const index = sortedLane.findIndex(task => task.id === drag.taskId)
              if (index >= 0) {
                const notice = t('board.movedToast', { id: drag.taskId, pos: index + 1 })
                announce(notice)
                toast.success(notice, { id: 'board-order' })
              }
            },
          },
        )
        announce(t('board.dropAt', { pos: targetPos }))
      } else {
        announce(commit && drag.valid ? t('board.orderUnchanged') : t('board.orderCanceled'))
        if (drag.kind === 'keyboard' && restoreFocus) {
          drag.handle.focus({ preventScroll: true })
        }
      }
    },
    [announce, canMove, moveTask, t],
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
      if (!canMove() || !BOARD_LANES.find((l) => l.key === laneKey)?.sortable) return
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
    [announce, canMove, moveDrag, t],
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

  // Cadora Iris 调整待办顺序 (F 19): phones reorder the to-do lane in a sheet.
  const [reordering, setReordering] = useState(false)
  const reorderable = lanesMap.todo.filter(task => !task.queueWait && task.kind !== 'parent').length
  const [pinnedId, setPinnedId] = useState<string>()
  const activePinId = orderPending && orderChange?.top ? orderChange.taskId : pinnedId
  const handlePin = (laneKey: BoardLaneKey, task: Task, buttonEl: HTMLButtonElement) => {
    if (dragRef.current || !canMove() || !BOARD_LANES.find((l) => l.key === laneKey)?.sortable) return
    const items = lanesRef.current[laneKey].filter(t => !t.queueWait && t.kind !== 'parent')
    const alreadyFirstInLane = items[0]?.id === task.id
    if (!alreadyFirstInLane || task.queuePos !== 1) {
      moveTask(
        { taskId: task.id, top: true },
        {
          onSuccess: queue => {
            if (queue.find(entry => entry.id === task.id)?.queuePos !== 1) {
              toast.info('任务顺序已变化，已同步最新结果', { id: 'board-order' })
              return
            }
            setPinnedId(task.id)
            const notice = t('board.pinnedToast', { id: task.id })
            announce(notice)
            toast.success(notice, { id: 'board-order' })
          },
        },
      )
      requestAnimationFrame(() => {
        buttonEl.focus({ preventScroll: true })
        buttonEl.closest('li')?.scrollIntoView({ block: 'nearest' })
      })
    }
    if (alreadyFirstInLane && task.queuePos === 1) {
      setPinnedId(task.id)
      const notice = t('board.pinnedToast', { id: task.id })
      announce(notice)
      toast.success(notice, { id: 'board-order' })
    }
  }

  function resetFilters() {
    onFiltersChange({ status: undefined, q: undefined, label: undefined })
  }

  return (
    <div className={BOARD_WRAP} ref={boardRef}>
      <ScrollHeader secondary className={desktop ? 'bg-(--ui-surface-2)' : undefined}>
        {desktop ? <BoardHeader
          runningCount={runs?.length}
          counts={boardCounts}
          filter={filter}
          query={query}
          onQuery={setQuery}
          onFilter={setFilter}
          headerAction={headerAction}
          laneVisibility={laneVisibility}
          onToggleLane={toggleLane}
          laneProblems={laneProblems}
          labelFilter={(labels.length > 0 || label) && (
            <LabelFilterButton labels={labels} label={label} onChange={setLabel} />
          )}
          limitNotice={limitNotice}
        /> : toolbar === 'search' ? (
          <div className="px-3 pt-2">
            <Control kind="input" autoFocus id="board-search" type="search" aria-label="搜索任务" placeholder="搜索任务、负责人或标签" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
        ) : null}
        {!desktop && <BoardFilterSheet open={toolbar === 'filter'} onOpenChange={open => onToolbarChange?.(open ? 'filter' : undefined)}
          query={query} filter={filter} label={label} labels={labels} counts={boardCounts} runningCount={runs?.length}
          showDone={laneVisibility.done} onToggleDone={() => toggleLane('done')}
          onApply={next => onFiltersChange({ q: next.q || undefined, status: next.status === 'all' ? undefined : next.status, label: next.label })} />}
        {!desktop && <ReorderSheet projectId={projectId} tasks={tasks} open={reordering} onOpenChange={setReordering} />}
        {!desktop && <LaneSwitcher showCanceled={activeKey === 'canceled'} onToggleCanceled={() => {
          const open = activeKey !== 'canceled'
          if (open !== laneVisibility.canceled) toggleLane('canceled')
          handleSelectMobileTab(open ? 'canceled' : 'todo')
        }} tabs={lanesMap} counts={boardCounts} active={activeKey} onSelect={handleSelectMobileTab} subtasks={subtasks} limitNotice={limitNotice}
          extra={<>
            {activeKey === 'todo' && reorderable > 1 && <button type="button" className="board-m-filter" aria-label="调整待办顺序" aria-haspopup="dialog" onClick={() => setReordering(true)}><ArrowUpDown aria-hidden /></button>}
            <button type="button" className="board-m-filter" aria-label="筛选任务" aria-expanded={toolbar === 'filter'} onClick={() => onToolbarChange?.(toolbar === 'filter' ? undefined : 'filter')}><ListFilter aria-hidden /></button>
            {headerAction && <span className="board-m-add">{headerAction}</span>}
          </>} />}
        <div className="mx-(--ui-space-12) pb-(--ui-space-8) lg:mx-(--ui-space-20)">
          <BotSlots updatedAt={slots.dataUpdatedAt} spaces={slots.data} bots={botRecords} pid={projectId}
            runningCount={countProjectWorkers(slots.data, projectId)} board={{ cachedSpaces: spaces.data, mergeSpaceIds }} />
        </div>
      </ScrollHeader>
      <p className="sr-only" id="board-keyboard-help">
        {t('board.keyboardHelp')}
      </p>

      {interventionList ? <InterventionList tasks={interventionList} bots={bots} onClear={resetFilters} /> : <div
        data-testid="kanban-board"
        aria-busy={orderPending}
        data-scroll-header-content=""
        aria-label={t('board.ariaLabel')}
        className={cn('isolate', boardRowClass)}
      >
        {(() => {
        const renderLane = (lane: (typeof displayedLanes)[number]): ReactNode => {
          const cards = lanesMap[lane.key]
          const items = lane.key === 'canceled' ? cards : cards.filter(task => !task.queueWait)
          const waiting = lane.key === 'canceled' ? [] : cards.filter(task => task.queueWait)
          const renderCard = (task: Task, isMoving = false) => (
            <BoardCard
              compact={!desktop}
              key={task.id}
              entryIndex={entryOrder.get(task.id)}
              task={task}
              bot={botOf(stageBotId(task))}
              bots={bots}
              subtasks={allChildren.get(task.id)}
              searchQuery={trimmedQuery}
              searchMatched={searchState.active && searchState.directCardIds.has(task.id)}
              matchedSubtaskIds={searchState.matchedSubtasksByParent.get(task.id)}
              unfold={!!label && !!allChildren.get(task.id)?.some(child => child.labels?.includes(label))}
              laneKey={desktop ? lane.key : laneOf(task) ?? lane.key}
              pinned={task.queuePos === 1 && (activePinId ? task.id === activePinId : task.pinned)}
              sortable={(desktop || toolbar === 'filter') && !task.queueWait && lane.sortable && (desktop || laneOf(task) === lane.key) && task.kind !== 'parent' && items.length > 1 && filter === 'all' && !query}
              isMoving={isMoving}
              holding={holdingId === task.id}
              onHandleKeyDown={(e) => handleKeyDown(e, lane.key, task)}
              onHandleBlur={() => handleBlur(task.id)}
              onPin={(btn) => handlePin(lane.key, task, btn)}
            />
          )
          const laneTitle = t(`board.${lane.key}`)
          const emptyTitle = desktop
            ? lane.key === 'merge' ? '暂无待合并任务' : lane.key === 'done' ? '暂无已完成任务' : t('board.emptyTitle', { lane: laneTitle })
            : `暂无${tabTitles[activeKey]}任务`
          const hasFilter = filter !== 'all' || !!query.trim() || !!label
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
              aria-label={!desktop && !mainTabs.some(key => key === activeKey) ? tabTitles[activeKey] : undefined}
              ref={setLaneEl}
              data-lane={lane.key}
              aria-labelledby={desktop ? `lane-${lane.key}` : mainTabs.some(key => key === activeKey) ? `mobile-lane-tab-${activeKey}` : undefined}
              className={desktop ? BOARD_LANE : 'flex min-w-0 flex-col gap-2'}
            >
              {desktop ? <LaneHeader laneKey={lane.key} sortable={lane.sortable} count={boardCounts.lanes[lane.key]} /> :
                <div className="board-m-lane-head">
                  <h3 data-testid={`mobile-lane-heading-${activeKey}`} className="board-m-lane-title">{tabTitles[activeKey]}</h3>
                  {(() => { const { running, queued } = projectSlots(slots.data, botRecords ?? [], projectId); return <span className="tabular-nums">{running ?? 0} 运行中 · {queued ?? 0} 排队</span> })()}
                </div>}

              {cards.length === 0 ? (
                <EmptyState
                  scope="section"
                  reason={hasFilter ? 'filtered' : 'new'}
                  title={hasFilter ? '没有匹配的任务' : emptyTitle}
                  detail={hasFilter ? '更改筛选条件后查看其他任务' : desktop ? t(`board.empty.${lane.key}`) : emptyHints[activeKey]}
                  action={hasFilter ? { size: 'compact', children: '清除筛选', onClick: resetFilters } : undefined}
                  actionContent={lane.key === 'todo' && activeCount === 0 && !hasFilter ? emptyAction : undefined}
                />
              ) : (
                <ol
                  ref={setListEl}
                  role="list"
                  data-lane-list={lane.key}
                  className="board-card-list grid content-start"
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
                            'flex items-center justify-start gap-1.5 rounded-[var(--radius)] border border-dashed px-3 text-(length:--ui-text-detail) font-semibold',
                            activeDragHere.valid
                              ? 'board-tint border-primary-border text-primary-ink'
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

                    const capped = desktop && lane.key === 'todo' && !todoExpanded && !activeDragHere && filter === 'all' && !query.trim() && items.length > 3
                    for (const task of capped ? items.slice(0, 3) : items) {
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
              {desktop && lane.key === 'todo' && !todoExpanded && filter === 'all' && !query.trim() && items.length > 3 && (
                <button type="button" className="board-more" onClick={() => setTodoExpanded(true)}>查看其余 {items.length - 3} 项</button>
              )}
              {desktop && lane.key === 'verify' && <OtherLanes counts={boardCounts} visibility={laneVisibility} onToggle={toggleLane}
                renderLane={key => { const other = displayedLanes.find(item => item.key === key); return other ? renderLane(other) : null }} />}
              {waiting.length > 0 && !(desktop && lane.key === 'todo' && !todoExpanded && filter === 'all' && !query.trim() && items.length > 3) && <section aria-label="等待中" className="grid gap-5">
                <h4 className="px-1 text-sm font-medium">等待中 ({waiting.length})</h4>
                {!desktop ? <ol className="board-card-list grid">{waiting.map(task => renderCard(task))}</ol> : waiting.map(task => <div key={task.id} data-task-id={task.id} className="min-w-0">
                  <TaskRow
                    task={task}
                    bot={botOf(stageBotId(task))}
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
        }
        // PC (Cadora Work Views W14): merge / done / canceled open inline under 其他状态 in the 验收中 column.
        return displayedLanes.filter(lane => !(desktop && TOGGLEABLE_LANES.some(key => key === lane.key))).map(renderLane)
        })()}
      </div>}

      {dragView && dragView.kind !== 'keyboard' && (
        <div className="pointer-events-none fixed inset-0 z-40" aria-hidden="true">
          <div
            ref={ghostRef}
            data-testid="drag-ghost"
            style={{ width: `${dragView.ghostWidth}px` }}
            className="absolute start-0 top-0 grid gap-1 rounded-[var(--radius)] border border-primary-border bg-card px-2.5 py-2 shadow-lg"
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
  entryIndex,
  task,
  bot,
  bots,
  subtasks,
  searchQuery,
  searchMatched,
  matchedSubtaskIds,
  unfold,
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
  entryIndex?: number
  task: Task
  bot?: Bot
  bots: Bot[]
  subtasks?: Task[]
  searchQuery?: string
  searchMatched?: boolean
  matchedSubtaskIds?: ReadonlySet<string>
  /** A label filter matched one of its sub-tasks. */
  unfold?: boolean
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
  // PC (Cadora Work Views W04/W05): a parent card always carries the 子任务 row, which unfolds the list.
  const pcFold = useIsDesktop('(min-width: 769px)') && !!visibleChildren?.length
  const summary = parentSummary(task, subtasks)
  const intervention = !summary && needsIntervention(task)
  const running = !summary && !intervention && isRunningTask(task)
  const run = running ? task.execution : undefined
  const backlog = !summary && !intervention && laneKey === 'todo'
  const cardState = intervention ? 'intervention' : running ? 'running' : backlog ? 'backlog' : undefined
  const priority = normalizePriority(task.priority)
  const taskLink = useRef<HTMLAnchorElement>(null)
  const push = getTaskPushInfo(task)
  const pm = bots.find(b => b.role === 'pm' && !b.deleted)
  const queued = cardQueueText(task) || task.queueReason || ''
  const parked = task.parkedReason ? blockedReason(task) : ''
  const progress = summary ? subtaskProgress(subtasks ?? []) : undefined
  const statusWord = summary ? '父任务'
    : task.state === 'awaiting_approval' ? task.kind === 'design' ? '看原型' : task.kind === 'plan' ? '确认方案' : '待确认'
    : task.runLimit ? '待决定'
    : task.state === 'paused' ? '已暂停'
    : intervention ? '待处理'
    : push.status === 'unpushed' ? t('task.push.unpushed')
    : run ? `${run.percent}%`
    : backlog ? '待派工'
    : task.state === 'done' ? '已合并'
    : t(`taskState.${displayState(task)}`)
  const statusInk = intervention || task.runLimit || push.status === 'unpushed' ? 'text-(--ui-warning-ink)'
    : task.state === 'awaiting_approval' ? 'text-(--ui-primary-ink)' : 'text-(--ui-ink-3)'
  const context = summary ? `已完成 ${progress?.done ?? 0} / ${progress?.total ?? 0} 个子任务`
    : intervention ? interventionNotice(task, parked || queued).reason
    : run ? `第 ${run.attempt} 次运行`
    : backlog && task.queueRank && !task.queueWait ? `队列第 ${task.queueRank} 位`
    : queued || (priority === 'high' ? '高优先级' : stageLabel(task) || '')
  const metaLine = summary ? context : [bot?.name ?? '待分派', context].filter(Boolean).join('   ·   ')

  return (
    <Card
      width="compact"
      render={<li />}
      {...staggerItem(entryIndex ?? Infinity)}
      data-task-id={task.id}
      data-lane={laneKey}
      data-core-card={cardState ?? 'neutral'}
      onClick={event => {
        // Keep text selectable and leave nested controls and portal clicks alone.
        const target = event.target
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return
        if (target.closest('button, a, [role="button"], [data-card-actions]') || window.getSelection()?.toString()) return
        taskLink.current?.click()
      }}
      data-sortable={sortable ? 'true' : 'false'}
      data-search-match={searchMatched ? 'true' : undefined}
      className={cn(
        'task-card relative cursor-pointer',
        searchMatched && 'ring-1 ring-primary/35',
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
          className="line-clamp-2 min-w-0 font-semibold hover:underline" title={task.title}>{task.title}</Link>
        {task.parkedReason?.trim() && <p className="text-(length:--ui-text-detail) text-muted-foreground [overflow-wrap:anywhere]">{blockedReason(task)}</p>}
        <ParentTaskLink task={task} />
      </> : <>
      {/* Cadora Iris card: id pill + one status word, the title, then who works on it and one line of context.
          Reasons, branches and actions live on the task page and in the inbox. */}
      <div className="flex min-w-0 items-center gap-(--ui-space-8)">
        <span data-card-id className="inline-flex shrink-0 items-center gap-(--ui-space-4) rounded-(--ui-radius-pill) bg-(--ui-surface-3) px-(--ui-space-8) text-(length:--ui-text-3) font-medium text-(--ui-ink-2) tabular-nums">
          <span aria-hidden className={cn('size-(--ui-space-4) rounded-(--ui-radius-pill) bg-(--ui-primary)', intervention && 'bg-(--ui-warning)', task.state === 'done' && 'bg-(--ui-success)')} />
          {task.id}
        </span>
        <span data-board-status className={cn('ms-auto min-w-0 truncate text-(length:--ui-text-detail) font-medium', statusInk)}>{statusWord}</span>
        {sortable && (
          <Action
            variant="ghost"
            iconOnly
            data-drag-handle-iris
            data-drag-handle
            data-task-id={task.id}
            data-lane={laneKey}
            data-holding={holding ? 'true' : undefined}
            aria-label={t('board.dragAria', { title: task.title })}
            aria-describedby="board-keyboard-help"
            onKeyDown={onHandleKeyDown}
            onBlur={onHandleBlur}
            className="board-handle -me-(--ui-space-8)"
          >
            <GripVertical className="size-4 shrink-0" aria-hidden />
          </Action>
        )}
      </div>
      <h4 className="min-w-0 text-(length:--ui-text-card) font-bold text-(--ui-ink-1)" title={task.title}>
        <Link to="/p/$pid/task/$tid" ref={taskLink} params={{ pid: task.projectId, tid: task.id }}
          data-inline-ref className="line-clamp-2 rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-primary">{task.title}</Link>
      </h4>
      <div data-assignment className="flex min-w-0 items-center gap-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-2)">
        {(summary ? pm : bot) && <MemberAvatar bot={(summary ? pm : bot)!} completed={task.state === 'done'} size={24} />}
        <span className="min-w-0 flex-1 truncate" title={metaLine}>{metaLine}</span>
        {progress && progress.total > 0 && !pcFold && (
          <span aria-hidden className="h-(--ui-space-4) w-1/4 shrink-0 overflow-hidden rounded-(--ui-radius-pill) bg-(--ui-surface-3)">
            <span className="block h-full rounded-(--ui-radius-pill) bg-(--ui-primary)" style={{ width: `${Math.round(progress.done / progress.total * 100)}%` }} />
          </span>
        )}
        {compact && pinned && <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary-ink"><Pin className="size-3.5" aria-hidden />置顶</span>}
        {sortable && !pinned && (
          <Action variant="ghost" iconOnly data-pin-button aria-label={t('board.pinAria', { title: task.title })}
            onClick={(e) => onPin(e.currentTarget)} className="-my-(--ui-space-8) -me-(--ui-space-8) shrink-0 text-(--ui-ink-3)">
            <Pin className="size-4 shrink-0" aria-hidden />
          </Action>
        )}
      </div>
      <ParentTaskLink task={task} />
      {/* Cadora Iris cards show progress only; the sub-tasks unfold when a search or label filter matched one of
          them, so the match stays visible. */}
      {(!!matchedSubtaskIds?.size || unfold || pcFold) && !!visibleChildren?.length && (
        <SubtaskFold
          parent={task}
          progressTasks={subtasks}
          subtasks={visibleChildren}
          bots={bots}
          searchQuery={searchQuery}
          matchedSubtaskIds={matchedSubtaskIds}
        />
      )}
      </>}
    </Card>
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
            <p className="text-(length:--ui-text-chat) text-pretty">{c.text}</p>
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
