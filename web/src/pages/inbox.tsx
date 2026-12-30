import { MotionFold } from '@/components/common/motion-fold'
import { ApiError } from '@/lib/http'
import { staggerItem } from '@/lib/motion'
import { Tabs } from '@/components/ui/tabs'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { Action, DirectoryRow, ListRow, Text } from '@/components/patterns'
import { Markdown } from '@/components/chat/markdown'
import { CardActions } from '@/components/chat/card-actions'
import { InboxDecisionDetail, useInboxDecision } from '@/components/inbox/decision-detail'
import { useIsDesktop, useIsFrameDesktop } from '@/lib/use-desktop'
import { useQuotaResetAction } from '@/lib/use-quota-reset-action'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeftToLine, Bell, Check, CheckCheck, ChevronDown, ChevronRight, CircleAlert, ClipboardCheck, GitMerge, ListChecks, MessagesSquare, TriangleAlert } from 'lucide-react'
import { ProjectMark, useProjectList } from '@/components/layout/desktop-frame'
import { ShotCompare } from '@/components/task/decision'
import { RunRecordSheet } from '@/components/task/run-record'
import { EmptyState, ListSkeleton, QueryView, TimeAgo } from '@/components/common'
import { decisionStepSkipError, useAllBots, useBots, useDecide, useInbox, useTask, useVerification, useMarkInboxRead, useMessages, useProjects, useResolveInbox, useReviewProposal, useTaskAction } from '@/lib/queries'
import { replaceUtcWithBeijing } from '@/lib/wait-reason'
import { JourneyBlock } from '@/components/common/journey'
import type { InboxItem, InboxKind, Journey, Message } from '@/lib/types'
import { inboxHistoryStorageKey } from '@/mock/config'
import { inboxMessageTarget, messageHash } from '@/lib/message-focus'
import { demoInboxHistory } from '@/lib/backend'
import type { InboxFilter } from '@/router'
import { exceptionStatus, inboxGroup } from '@/lib/inbox-groups'
import { MemberAvatar } from '@/components/bot/avatar'
import { CriteriaList } from '@/components/task'
import './inbox.css'

// 需你拍板 = 待审提案、决策卡、待确认的原型/合并；异常与卡住 = 失败（重试上限、已回退、卡住）、额度受限、
// 被打回或卡住的决策。节点离线、预算用完、欠账不属于这两组，收在下方「其他通知」，不混进分组卡片。
const statusLabels: Record<InboxKind, string> = {
  prototype: '原型待确认',
  merge: '待合并',
  decision: '待拍板',
  knowledge: '提案待审',
  debt: '欠账待补',
  failure: '异常',
  quota: '额度受限',
  budget: '预算受限',
  space: '空间离线',
}

function validTime(at: number) {
  return Number.isFinite(at) && at > 0 && at <= 8.64e15
}

const HANDLED_KEY = inboxHistoryStorageKey()
const HANDLED_LIMIT = 30

/** An item the user acted on here. The server drops it from the inbox, so the page keeps it as history. */
interface Handled { item: InboxItem; outcome: string; at: number; optionId?: string }

let handledCache: Handled[] | null = null
const handledListeners = new Set<() => void>()
function readHandled(): Handled[] {
  if (handledCache) return handledCache
  try {
    const raw = JSON.parse(localStorage.getItem(HANDLED_KEY) ?? '[]')
    handledCache = Array.isArray(raw) ? raw.filter((h): h is Handled => !!h?.item?.id && typeof h.outcome === 'string') : []
  } catch {
    handledCache = []
  }
  return handledCache
}
function recordHandled(item: InboxItem, outcome: string, optionId?: string) {
  const handledItem = item.kind === 'decision' ? item : { ...item, actions: [] }
  const next = [{ item: handledItem, outcome, at: Date.now(), optionId }, ...readHandled().filter(h => h.item.id !== item.id)].slice(0, HANDLED_LIMIT)
  handledCache = next
  try { localStorage.setItem(HANDLED_KEY, JSON.stringify(next)) } catch { /* storage full or blocked: keep it for this session */ }
  handledListeners.forEach(fn => fn())
}
function useHandled() {
  return useSyncExternalStore(
    (fn) => { handledListeners.add(fn); return () => { handledListeners.delete(fn) } },
    readHandled,
  )
}

const newestFirst = (a: { at: number }, b: { at: number }) => b.at - a.at
type CardTone = 'danger' | 'success' | 'warning' | 'neutral'

const DRAFT_QUESTION_RE = /^(?:「([^」]+)」)?(?:按这个草案建\s*(\d+)\s*个任务|先按这\s*(\d+)\s*个任务开工)吗[？?]?$/

interface DraftTaskItem {
  title: string
  side?: string
  assignee?: string
  criteria?: string[]
}

interface DraftInfo {
  decisionId: string
  title: string
  summary?: string
  tasks: DraftTaskItem[]
  detail?: string
  journey?: Journey
}

function parseDraftQuestion(title: string): { titleFromQuestion?: string; count: number } | null {
  const m = DRAFT_QUESTION_RE.exec(title.trim())
  if (!m) return null
  return { titleFromQuestion: m[1]?.trim() || undefined, count: Number(m[2] ?? m[3]) }
}

function parseRawDraft(raw?: string): { title?: string; tasks?: { title?: string; side?: string; bot?: string; criteria?: string[] }[] } | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function resolveDraftInfo(
  decisionId: string,
  titleFromQuestion: string | undefined,
  messages: Message[] | undefined,
): DraftInfo {
  const list = messages ?? []
  const textDraft = list.find(
    (m): m is Extract<Message, { kind: 'text' }> =>
      m.kind === 'text' && m.decisionId === decisionId && !!(m.tasks?.length || m.draftState || m.detail || m.draft),
  )
  const decisionDraft = !textDraft
    ? list.find(
        (m): m is Extract<Message, { kind: 'decision' }> =>
          m.kind === 'decision' && m.decisionId === decisionId && !!m.draft,
      )
    : undefined

  let summary: string | undefined
  let detail: string | undefined
  let tasks: DraftTaskItem[] = []
  let rawTitle: string | undefined

  if (textDraft) {
    const raw = parseRawDraft(textDraft.draft)
    rawTitle = raw?.title?.trim() || undefined
    summary = (textDraft.summary || textDraft.text || '').trim() || undefined
    detail = textDraft.detail?.trim() || undefined
    if (textDraft.tasks?.length) {
      tasks = textDraft.tasks.filter((_, i) => !textDraft.draftTaskIds?.[i]).map((task) => ({
        title: task.title,
        side: task.side,
        assignee: task.botName,
        criteria: task.criteria,
      }))
    } else if (raw?.tasks?.length) {
      tasks = raw.tasks
        .filter((_, i) => !textDraft.draftTaskIds?.[i])
        .filter((task): task is { title: string; side?: string; bot?: string; criteria?: string[] } => !!task?.title)
        .map((task) => ({ title: task.title, side: task.side, assignee: task.bot, criteria: task.criteria }))
    }
  } else if (decisionDraft?.draft) {
    summary = decisionDraft.draft.summary?.trim() || undefined
    tasks = (decisionDraft.draft.tasks ?? []).map((task) => ({
      title: task.title,
      assignee: task.assignee,
      criteria: task.criteria,
    }))
  }

  const firstTaskTitle = tasks[0]?.title.replace(/^(前端|后端)\s*[:：]\s*/, '').trim()
  const title = rawTitle || titleFromQuestion || firstTaskTitle || (summary ? summary.slice(0, 40) : '')
  return { decisionId, title, summary, tasks, detail, journey: textDraft?.journey ?? decisionDraft?.draft?.journey }
}

function formatDraftTitle(info: DraftInfo, count: number): string {
  const label = info.title ? `${info.decisionId} · ${info.title}` : info.decisionId
  return `${label} · 建 ${count} 个任务吗？`
}

export default function InboxPage() {
  const { t } = useTranslation()
  // The tablet frame at 768px uses the mobile header with the original inbox list.
  const desktop = useIsDesktop('(min-width: 768px)')
  const desktopHeader = useIsFrameDesktop()
  // Cadora Iris PC inbox: list on the left, the selected item's detail on the right.
  const split = useIsDesktop('(min-width: 1280px)')
  const [selectedOtherId, setSelectedOtherId] = useState<string>()
  const [submittingDecision, setSubmittingDecision] = useState<InboxItem>()
  const inbox = useInbox()
  const storedHistory = useHandled()
  const { filter = 'pending', decision: decisionId } = useSearch({ from: '/inbox' })
  const navigate = useNavigate({ from: '/inbox' })
  // The chip switches at once; the URL filter follows only after fresh data arrives.
  const [requestedFilter, setRequestedFilter] = useState<InboxFilter>()
  const selectedFilter = requestedFilter ?? filter
  const filterRequest = useRef(0)
  const filterPending = selectedFilter !== filter
  const [demoHistory] = useState(() => demoInboxHistory?.() ?? [])
  const storedIds = new Set(storedHistory.map(entry => entry.item.id))
  const handled = [...storedHistory, ...demoHistory.filter(entry => !storedIds.has(entry.item.id))]
  const [historyOpen, setHistoryOpen] = useState(true)
  const [noticesExpanded, setNoticesExpanded] = useState<boolean>()
  const filterRail = useRef<HTMLDivElement>(null)
  const markRead = useMarkInboxRead()
  // Show the read mark immediately and remove it if the server rejects the write.
  const [marked, setMarked] = useState<ReadonlySet<string>>(() => new Set())
  const markInFlight = useRef(false)
  const items = inbox.data ?? []
  const liveIds = new Set(items.map(item => item.id))
  // An item can return to the inbox after another failed attempt.
  const history = handled.filter(entry => !liveIds.has(entry.item.id))
  const decisions = items.filter(item => inboxGroup(item) === 'decisions').sort(newestFirst)
  const exceptions = items.filter(item => inboxGroup(item) === 'exceptions').sort(newestFirst)
  const notices = items.filter(item => !inboxGroup(item)).sort(newestFirst)
  const groups = [
    { id: 'decisions', title: '等你拍板', items: decisions },
    { id: 'exceptions', title: '异常与卡住', items: exceptions },
  ] as const
  // Three tabs as in Cadora Iris: 待处理 (every group still waiting), 已处理, 全部. A single-group link
  // (?filter=decisions …) still narrows the list and keeps 待处理 selected.
  const filters = [
    { id: 'pending', label: '待处理', count: items.length },
    { id: 'handled', label: '已处理', count: history.length },
    { id: 'all', label: '全部', count: items.length + history.length },
  ] as const
  const tab: 'pending' | 'handled' | 'all' = filter === 'all' || filter === 'handled' ? filter : 'pending'
  const broad = filter === 'all' || filter === 'pending'
  const visibleGroups = groups.filter(group => (broad || filter === group.id) && group.items.length > 0)
  const noticesOpen = noticesExpanded ?? !desktop
  const showNotices = broad || filter === 'notices'
  const visibleNotices = (filter === 'notices' || (broad && noticesOpen)) ? notices.length : 0
  const noticeOffset = visibleGroups.reduce((count, group) => count + group.items.length, 0)
  const filterCount = filter === 'decisions' ? decisions.length : filter === 'exceptions' ? exceptions.length
    : filter === 'notices' ? notices.length : filters.find(item => item.id === filter)?.count ?? 0
  const showEmptyGroup = broad
    ? !visibleGroups.length && !notices.length && (filter === 'pending' || !history.length)
    : filterCount === 0
  const countsReady = inbox.data !== undefined
  const listed = [...visibleGroups.flatMap(group => group.items), ...(showNotices && (filter === 'notices' || noticesOpen) ? notices : [])]
  const handledDecision = history.find(({ item }) => item.kind === 'decision' && item.id === decisionId)
  const selectedDecision = items.find(item => item.kind === 'decision' && item.id === decisionId) ?? handledDecision?.item
    ?? (submittingDecision?.id === decisionId ? submittingDecision : undefined)
  const selected = selectedDecision ?? listed.find(item => item.id === selectedOtherId) ?? (split ? listed[0] : undefined)
  const mobileDecisionOpen = !split && selected?.kind === 'decision'
  const mobileDetail = useRef<HTMLDivElement>(null)
  const decisionOpener = useRef<HTMLElement>(null)
  useEffect(() => {
    if (mobileDecisionOpen) mobileDetail.current?.focus({ preventScroll: true })
    else {
      decisionOpener.current?.focus({ preventScroll: true })
      decisionOpener.current = null
    }
  }, [mobileDecisionOpen])
  const openDecision = (id: string) => {
    if (!split && document.activeElement instanceof HTMLElement) decisionOpener.current = document.activeElement
    setSelectedOtherId(undefined)
    void navigate({ search: previous => ({ ...previous, decision: id }), replace: true, resetScroll: false })
  }
  // Both columns share the layout scroller, so a newly picked item starts from its title.
  const scrollToTop = () => { if (split) filterRail.current?.closest('main')?.scrollTo({ top: 0 }) }
  const closeDetail = () => {
    setSelectedOtherId(undefined)
    if (decisionId) void navigate({ search: previous => ({ ...previous, decision: undefined }), replace: true, resetScroll: false })
  }
  const selectedDetail = selected && (
    <InboxSelectedDetail key={selected.id} item={selected} ownScroll={!split}
      handledDecision={handledDecision}
      onDecisionPending={pending => {
        if (pending && decisionId !== selected.id) openDecision(selected.id)
        setSubmittingDecision(previous => pending ? selected : previous?.id === selected.id ? undefined : previous)
      }} />
  )
  const cardProps = (item: InboxItem) => ({
    mode: 'list' as const,
    selected: split && item.id === selected?.id,
    onSelect: () => {
      if (item.kind === 'decision') openDecision(item.id)
      else {
        closeDetail()
        setSelectedOtherId(item.id)
      }
      scrollToTop()
    },
  })
  const isRead = (item: InboxItem) => !!item.read || marked.has(item.id)
  const unread = items.filter(item => !isRead(item))

  async function markAllRead() {
    const ids = unread.map(item => item.id)
    if (markInFlight.current || !ids.length) return
    markInFlight.current = true
    setMarked(new Set(ids))
    try {
      await markRead.mutateAsync(ids)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const result = await inbox.refetch({ cancelRefetch: false })
        toast.error(result.isError
          ? '已读状态已变化，暂时无法获取最新状态，请稍后再试'
          : '已读状态已变化，已同步最新结果')
      } else {
        toast.error('标为已读没有成功，请稍后再试')
      }
    } finally {
      setMarked(new Set())
      markInFlight.current = false
    }
  }

  async function selectFilter(next: InboxFilter) {
    if (selectedFilter === next || (next === 'pending' && tab === 'pending' && !requestedFilter)) return
    const request = ++filterRequest.current
    if (next === filter) {
      setRequestedFilter(undefined)
      return
    }
    setRequestedFilter(next)
    const result = await inbox.refetch({ cancelRefetch: false })
    if (request !== filterRequest.current) return
    setRequestedFilter(undefined)
    if (result.isError) {
      toast.error('无法获取筛选结果，请稍后再试')
      return
    }
    void navigate({ search: { filter: next === 'pending' ? undefined : next }, replace: true })
    filterRail.current?.closest('main')?.scrollTo({ top: 0 })
  }

  const markReadAction = (
    <button type="button" className={desktopHeader && !split
      ? 'inline-flex h-(--ui-control-h-icon) items-center gap-2 rounded-(--ui-radius-control) px-1 text-(length:--ui-text-2) text-(--ui-ink-2) disabled:opacity-50 max-lg:w-(--ui-control-h-icon) max-lg:justify-center [&_svg]:size-(--ui-icon-md) max-lg:[&_svg]:size-(--ui-icon-lg)'
      : 'inline-flex h-(--ui-control-h-icon) items-center gap-(--ui-space-6) rounded-(--ui-radius-control) px-1 text-(length:--ui-text-detail) text-(--ui-ink-2) disabled:opacity-50 [&_svg]:size-(--ui-icon-sm)'}
      aria-label="全部已读" disabled={!unread.length || marked.size > 0} aria-busy={marked.size > 0} onClick={markAllRead}>
      <CheckCheck aria-hidden strokeWidth={1.75} /><span className={desktopHeader && !split ? 'max-lg:sr-only' : undefined}>全部已读</span>
    </button>
  )
  const selectedTab: 'pending' | 'handled' | 'all' = selectedFilter === 'all' || selectedFilter === 'handled' ? selectedFilter : 'pending'

  const filterTabs = (
    <Tabs className={split ? 'inbox-filters' : 'inbox-filters lg:reading-width'} label="筛选收件箱" value={selectedTab} onChange={selectFilter}
      items={filters.map(({ id, label, count }) => ({
        value: id,
        label: <>{label}{countsReady && <span className="inbox-tab-count">{count}</span>}</>,
        accessibleLabel: countsReady ? `${label} ${count}` : label,
      }))} />
  )

  const subtitle = countsReady ? `${items.length} 项待处理 · ${history.length} 项已处理` : '跨项目待你决策、验收与处理的事项'
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const toggleGroup = (id: string) => setFolded(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  return (
    <div className="inbox-page" data-split={split || undefined} data-g10={split || !desktopHeader || undefined}>
      {/* Cadora Inbox G10 (PC): the list column carries its own title; the pane has the item's project bar. */}
      {!split && <div className="inbox-top" inert={mobileDecisionOpen}>
        <PageTopBar
          desktop={desktopHeader}
          testId="inbox-bar"
          title="收件箱"
          subtitle={subtitle}
          mobileCompact
          back={desktopHeader ? 'home' : false}
          action={markReadAction}
        />
        <div ref={filterRail} className="inbox-filter-rail">
          {filterTabs}
        </div>
      </div>}

      <div className="inbox-split">
      <div className="inbox-list" data-reading-surface={split || undefined} inert={mobileDecisionOpen}>
      {split && <PageTopBar desktop testId="inbox-bar" title="收件箱"
        action={<><span className="sr-only">{subtitle}</span>{markReadAction}</>} />}
      {split && <div ref={filterRail} className="inbox-filter-rail">{filterTabs}</div>}
      <div className={split ? 'inbox-content' : 'inbox-content lg:reading-width'} aria-busy={filterPending}>
        <QueryView
          query={{ ...inbox, data: inbox.data && { items, history } }}
          isEmpty={data => !data.items.length && !data.history.length}
          loading={<ListSkeleton rows={4} avatar={false} />}
          empty={desktop
            ? <EmptyState icon={<CheckCheck />} title={t('inbox.allClear')} detail={t('inbox.allClearDetail')} />
            : <div data-testid="inbox-empty"><EmptyState icon={<CheckCheck />} title={t('inbox.mobileAllClear')} detail={t('inbox.mobileAllClearDetail')} /></div>}
        >
          {() => (
            <>
              {visibleGroups.map((group, groupIndex) => (
                <section key={group.id} aria-labelledby={`inbox-group-${group.id}`} className="inbox-group">
                  <div id={`inbox-group-${group.id}`}>
                    <InboxSectionTitle title={group.title} count={group.items.length} open={!folded.has(group.id)} onToggle={split || !desktopHeader ? () => toggleGroup(group.id) : undefined} />
                  </div>
                  <MotionFold open={!folded.has(group.id)}>
                  <ul>
                    {group.items.map((item, index) => (
                      <li key={item.id} {...staggerItem(index + visibleGroups.slice(0, groupIndex).reduce((count, previous) => count + previous.items.length, 0))}>
                        <InboxCard item={item} unread={!isRead(item)} alignActionsToEnd={desktopHeader} {...cardProps(item)} />
                      </li>
                    ))}
                  </ul>
                  </MotionFold>
                </section>
              ))}
              {showEmptyGroup && (
                <EmptyState icon={<CheckCheck />} title="这组没有待处理事项" />
              )}
              {showNotices && notices.length > 0 && (
                <section aria-label="其他通知" className="inbox-group" data-testid="inbox-notices">
                  <InboxSectionTitle title="其他通知" count={notices.length} open={noticesOpen}
                    onToggle={broad ? () => setNoticesExpanded(!noticesOpen) : undefined} />
                  <MotionFold open={filter === 'notices' || noticesOpen}>
                    <ul>
                      {notices.map((item, index) => (
                        <li key={item.id} {...staggerItem(visibleNotices ? noticeOffset + index : Infinity)}>
                          <InboxCard item={item} unread={!isRead(item)} alignActionsToEnd={desktopHeader} {...cardProps(item)} />
                        </li>
                      ))}
                    </ul>
                  </MotionFold>
                </section>
              )}
              {(filter === 'all' || filter === 'handled') && <HandledSection entries={history} desktop={desktop}
                staggerOffset={noticeOffset + visibleNotices} open={historyOpen} onToggle={filter === 'all' ? () => setHistoryOpen(open => !open) : undefined}
                onOpenDecision={id => { openDecision(id); scrollToTop() }} />}
            </>
          )}
        </QueryView>
      </div>
      </div>
      {!split && selected && (
        <div className="inbox-sheet" role="dialog" aria-label={mobileDecisionOpen ? '决策详情' : '验收详情'}
          aria-modal={mobileDecisionOpen || undefined} tabIndex={mobileDecisionOpen ? -1 : undefined} ref={mobileDetail}
          onKeyDown={mobileDecisionOpen ? event => { if (event.key === 'Escape') closeDetail() } : undefined}>
          {/* Cadora Inbox M22: the same project bar as the PC pane, with the way back to the list. */}
          <InboxPaneHeader item={selected} onBack={closeDetail} />
          {selectedDetail}
        </div>
      )}
      {split && (
        <aside className="inbox-pane" aria-label="事项详情" data-reading-surface>
          {selected && <InboxPaneHeader item={selected} />}
          {selected
            ? selectedDetail
            : inbox.data && <EmptyState icon={<CheckCheck />} title="选择左侧的事项查看详情" />}
        </aside>
      )}
      </div>
    </div>
  )
}

function InboxSectionTitle({ title, count, open, onToggle }: { title: string; count: number; open: boolean; onToggle?: () => void }) {
  if (!onToggle) return <h2>{title} <span>{count}</span></h2>
  return (
    <h2>
      <button type="button" aria-expanded={open} onClick={onToggle} className="inbox-history-toggle">
        <span>{title}</span>
        <span className="tabular-nums">{count}</span>
        <ChevronDown aria-hidden className="inbox-history-chevron" />
      </button>
    </h2>
  )
}

/** Cadora Inbox G10: the pane's bar names the item's project and task, with a way into its group chat. */
function InboxPaneHeader({ item, onBack }: { item: InboxItem; onBack?: () => void }) {
  const projects = useProjectList()
  const pid = item.projectId ?? item.affectedTasks?.[0]?.projectId
  const index = projects.findIndex(project => project.id === pid)
  const taskId = item.taskId ?? (item.affectedTasks?.length === 1 ? item.affectedTasks[0].id : undefined)
  if (onBack && item.kind === 'decision') {
    return (
      <PageTopBar desktop={false} title={(pid && (projects[index]?.name ?? pid)) || '决策详情'}
        mobileCompact mobileLeading={index >= 0 ? <ProjectMark index={index} size="sm" /> : undefined}
        back={{ label: '返回收件箱', onClick: onBack }}
        action={pid && <Action variant="ghost" iconOnly aria-label="项目群聊" nativeButton={false}
          render={<Link to="/p/$pid/group" params={{ pid }} search={taskId ? { thread: taskId } : {}} />}><MessagesSquare aria-hidden /></Action>} />
    )
  }
  return (
    <header className="frame-view-header inbox-pane-head pt-safe" data-page-top-bar={onBack ? 'mobile' : undefined}>
      {onBack && <button type="button" className="iris-icon-btn" aria-label="返回收件箱" onClick={onBack}><ArrowLeftToLine aria-hidden /></button>}
      {pid ? <>
        {index >= 0 && <ProjectMark index={index} size="sm" />}
        <span className="inbox-pane-project truncate">{projects[index]?.name ?? pid}</span>
        {taskId && <><span aria-hidden className="inbox-pane-sep">·</span>
          <Link to="/p/$pid/task/$tid" params={{ pid, tid: taskId }} className="frame-filter-chip"><span aria-hidden className="frame-filter-dot" />{taskId}</Link></>}
        <Link to="/p/$pid/group" params={{ pid }} search={taskId ? { thread: taskId } : {}} className="inbox-pane-chat"><MessagesSquare aria-hidden /><span>项目群聊</span></Link>
      </> : <span className="inbox-pane-project truncate">{item.quotaTarget?.name ?? (item.kind === 'space' ? '空间管理' : '通知')}</span>}
    </header>
  )
}

/** Handled items, newest first, below everything still waiting on the user. */
function HandledSection({ entries, desktop, open, onToggle, staggerOffset, onOpenDecision }: {
  entries: Handled[]; desktop: boolean; open: boolean; onToggle?: () => void; staggerOffset: number
  onOpenDecision: (id: string) => void
}) {
  const { t } = useTranslation()
  const projects = useProjects()
  if (entries.length === 0) return null
  return (
    <section aria-label="已处理" className="inbox-group" data-testid="inbox-handled">
      <InboxSectionTitle title="已处理" count={entries.length} open={open} onToggle={onToggle} />
      <MotionFold open={!onToggle || open}>
        <ul className="inbox-history">
          {entries.map(({ item, outcome, at }, index) => {
            const motion = staggerItem(!onToggle || open ? staggerOffset + index : Infinity)
            const project = projects.data?.find(p => p.id === item.projectId)
            // Cadora Iris 处理历史 (F 16): avatar, title, when and how it was handled, and a way back to it.
            const openDecision = item.kind === 'decision' ? () => onOpenDecision(item.id) : undefined
            if (!desktop) return <HandledRow key={item.id} motion={motion} item={item} outcome={outcome} at={at} onOpenDecision={openDecision} />
            return (
              <ListRow
                as="li"
                key={item.id}
                {...motion}
                className={openDecision ? 'relative focus-within:outline-(length:--ui-focus-width) focus-within:outline-(--ui-focus) focus-within:-outline-offset-(--ui-focus-width)' : undefined}
                leading={<Check aria-hidden className="size-4 text-muted-foreground" />}
                label={openDecision
                  ? <button type="button" className="inbox-card-select max-w-full truncate align-bottom" title={item.title} onClick={openDecision}>{item.title}</button>
                  : <span title={item.title}>{item.title}</span>}
                meta={[project?.name, statusLabels[item.kind] && t(`inbox.kind.${item.kind}`)].filter(Boolean).join(' · ')}
              >
                <Text kind="meta" render={<div />} className="flex shrink-0 flex-col items-end">
                  <span>{outcome}</span>
                  {validTime(at) && <TimeAgo at={at} />}
                </Text>
              </ListRow>
            )
          })}
        </ul>
      </MotionFold>
    </section>
  )
}

function HandledRow({ item, outcome, at, motion, onOpenDecision }: {
  item: InboxItem; outcome: string; at: number; motion: ReturnType<typeof staggerItem>; onOpenDecision?: () => void
}) {
  const allBots = useAllBots().data
  const owner = allBots?.find(bot => !!item.taskId && bot.currentTaskId === item.taskId) ?? allBots?.find(bot => bot.projectId === item.projectId && bot.role === 'pm')
  const body = <>
    <span className="flex shrink-0" aria-hidden>{owner ? <MemberAvatar bot={owner} size={36} still /> : <Check className="size-(--ui-icon-md) text-(--ui-ink-3)" />}</span>
    <span className="grid min-w-0 flex-1 gap-(--ui-space-4)">
      <span className="truncate text-(length:--ui-text-2) font-medium text-(--ui-ink-1)" title={item.title}>{item.title}</span>
      <span className="truncate text-(length:--ui-text-3) text-(--iris-muted)">{validTime(at) && <><TimeAgo at={at} /> · </>}{outcome}</span>
    </span>
    <ChevronRight aria-hidden className="size-(--ui-icon-sm) shrink-0 text-(--ui-ink-3)" />
  </>
  const className = 'flex min-h-(--ui-row-h-xl) items-center gap-(--ui-space-12) border-b border-(--iris-row-seam) outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-(--ui-focus)'
  return (
    <li {...motion}>
      {onOpenDecision
        ? <button type="button" className={`${className} w-full text-start`} onClick={onOpenDecision}>{body}</button>
        : item.kind === 'prototype' && item.prototypeId
        ? <Link to="/proto/$protoId" params={{ protoId: item.prototypeId }} search={{ task: item.taskId }} className={className}>{body}</Link>
        : item.taskId && item.projectId
          ? <Link to="/p/$pid/task/$tid" params={{ pid: item.projectId, tid: item.taskId }} className={className}>{body}</Link>
          : item.projectId && item.kind === 'knowledge'
            ? <Link to="/p/$pid/knowledge" params={{ pid: item.projectId }} className={className}>{body}</Link>
            : <div className={className}>{body}</div>}
    </li>
  )
}

function InboxCardTitle({ title, unread }: { title: string; unread?: boolean }) {
  return (
    <div className="inbox-card-title-row">
      <h3 className="inbox-card-title" title={title}>{title}</h3>
      {unread && <span className="inbox-unread">未读</span>}
    </div>
  )
}

function InboxSelectedDetail({ item, ownScroll, handledDecision, onDecisionPending }: {
  item: InboxItem
  ownScroll: boolean
  handledDecision?: Handled
  onDecisionPending: (pending: boolean) => void
}) {
  const decisionDetails = useInboxDecision(item)
  return <InboxCard item={item} unread={false} alignActionsToEnd mode="detail" ownScroll={ownScroll}
    decisionDetails={decisionDetails} handledDecision={handledDecision} onDecisionPending={onDecisionPending} />
}

function InboxCard({ item, unread, alignActionsToEnd, mode = 'card', selected, onSelect, ownScroll, decisionDetails, handledDecision, onDecisionPending }: {
  item: InboxItem
  unread: boolean
  alignActionsToEnd: boolean
  /** card: everything on the card; list: a selectable row of the split view; detail: the split view's pane. */
  mode?: 'card' | 'list' | 'detail'
  selected?: boolean
  onSelect?: () => void
  /** The decision text scrolls inside the sheet; in the split view it grows in the layout scroller. */
  ownScroll?: boolean
  decisionDetails?: ReturnType<typeof useInboxDecision>
  handledDecision?: Handled
  onDecisionPending?: (pending: boolean) => void
}) {
  const { t } = useTranslation()
  const projects = useProjects()
  const navigate = useNavigate()
  const act = useTaskAction(item.projectId)
  const decide = useDecide(item.projectId, item.taskId)
  const resolve = useResolveInbox()
  // Cadora Iris 待办已处理 (B 29): the toast says how many are still waiting.
  const waitingCount = useInbox().data?.length ?? 0
  const review = useReviewProposal()
  const affected = item.affectedTasks ?? []
  const firstTask = affected[0]
  const projectId = item.projectId ?? (affected.every(task => task.projectId === firstTask?.projectId) ? firstTask?.projectId : undefined)
  const projectName = projects.data?.find(project => project.id === projectId)?.name?.trim()
  const source = projectName || item.quotaTarget?.name || (item.kind === 'space' ? '空间管理' : undefined)
  const group = inboxGroup(item)
  const issue = group === 'exceptions'
  const status = (issue && ['failure', 'decision'].includes(item.kind) && exceptionStatus(item)) || (item.waiting ? '等待恢复' : statusLabels[item.kind])
  const tone: CardTone = issue ? 'danger' : item.kind === 'merge' ? 'success' : group && status ? 'warning' : 'neutral'
  const reset = useQuotaResetAction(item.quotaTarget)
  const busy = act.isPending || decide.isPending || resolve.isPending || review.isPending
  const decisionId = item.kind === 'decision' ? item.id.replace(/^decision:/, '') : undefined
  const decisionDetail = mode === 'detail' && !!decisionId
  const decision = decisionDetails?.decision
  const decisionLoading = decisionDetail && !!decisionDetails?.loading
  const chosenOptionId = handledDecision?.optionId ?? decision?.chosen
  const choice = handledDecision?.outcome.match(/^已选择：(.+)$/s)?.[1] || decision?.chosenLabel
    || decision?.options?.find(option => option.id === chosenOptionId)?.label
    || item.actions?.find(action => action.id === chosenOptionId)?.label
  const decisionResolved = !!(handledDecision || choice || chosenOptionId || decision?.resolved || (decision?.kind === 'decision' && decision.createdTasks?.length))
  const draftMeta = item.kind === 'decision' ? parseDraftQuestion(item.title ?? '') : null
  const isDraftDecision = !!(draftMeta && decisionId)
  const pmMessages = useMessages(item.projectId ? `pm:${item.projectId}` : '', isDraftDecision && !!item.projectId)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  const draftInfo = isDraftDecision
    ? resolveDraftInfo(decisionId, draftMeta.titleFromQuestion, pmMessages.data)
    : undefined
  const displayTitle = draftInfo && draftMeta ? formatDraftTitle(draftInfo, draftMeta.count) : item.title
  const title = item.taskId && !displayTitle?.startsWith(item.taskId) ? `${item.taskId} ${displayTitle ?? ''}`.trim() : displayTitle
  const displayItem = title !== item.title ? { ...item, title } : item
  const detail = item.detail?.trim() ? replaceUtcWithBeijing(item.detail).trim() : ''
  const summary = detail.split(/\r?\n/).find(line => line.trim())?.trim() || draftInfo?.summary
  const Icon = { danger: CircleAlert, success: GitMerge, warning: ClipboardCheck, neutral: Bell }[tone]
  const allBots = useAllBots().data
  const owner = allBots?.find(bot => !!item.taskId && bot.currentTaskId === item.taskId) ?? allBots?.find(bot => bot.projectId === projectId && bot.role === 'pm')

  const options = item.actions ?? []
  const decisionActions = decision?.decisionId === decisionId && decision?.options
    ? decision.options.map(option => ({
      id: option.id,
      label: option.label,
      primary: option.recommended || options.some(action => action.id === option.id && action.primary),
    }))
    : options.filter(action => action.id !== 'view')
  const operations = (decisionResolved ? [] : options).filter(action => action.id !== 'view')
  const primary = operations.find(action => action.primary) ?? operations[0]
  const investigationProposal = item.decisionKind === 'investigate_proposal'
  const secondary = operations.filter(action => item.quotaTarget || action !== primary)
  const primaryLabel = primary?.id === 'merge' ? '确认并合并' : primary?.id === 'approve' ? '确认通过'
    : primary?.id === 'retry' && status === '重试上限' ? '再给 2 次机会' : primary?.label
  const requiresTask = item.kind === 'merge' || item.kind === 'prototype' || primary?.id === 'retry'
  const showPrimary = !!primaryLabel && (!requiresTask || !!item.taskId)
  const hasTaskLink = !!(item.taskId && item.projectId) || affected.length === 1
  // Suggestions and plans open the chat message they were raised from, in that conversation.
  const [decisionView, decisionProject] = decision?.conversationId.split(':') ?? []
  const messageTarget = inboxMessageTarget(item) ?? (
    decision?.id && decisionProject && (decisionView === 'pm' || decisionView === 'group')
      ? { view: decisionView, projectId: decisionProject, messageId: decision.id }
      : undefined
  )
  const hasDetailsLink = hasTaskLink || !!(messageTarget || item.prototypeId || (item.projectId && (item.kind === 'knowledge' || decisionId)))
  const canView = hasDetailsLink || !!(detail || draftInfo || affected.length)
  const inlineView = !messageTarget && !!(draftInfo || item.quotaTarget || !hasDetailsLink)
  const viewLabel = item.kind === 'prototype' && item.prototypeId ? '查看原型'
    // Quota cards expand to the tasks they hold up (each linked), so they read 查看任务 too.
    : issue && !messageTarget && ((hasTaskLink && !inlineView) || (!!item.quotaTarget && affected.length > 0)) ? '查看任务' : '查看详情'
  const proposalSecondary = canView ? [{ id: 'view', label: viewLabel }, ...secondary] : secondary
  const proposalActions = primary && (alignActionsToEnd ? [...proposalSecondary, primary] : [primary, ...proposalSecondary])

  const label = (actionId: string) => options.find(a => a.id === actionId)?.label
  const run = async (actionId: string) => {
    const remaining = Math.max(0, waitingCount - 1)
    const handledNotice = remaining ? `已处理，收件箱还剩 ${remaining} 项` : '已处理，收件箱已清空'
    if (actionId === 'view' && inlineView) {
      setDetailsOpen(open => !open)
      return
    }
    if (actionId === 'view') {
      if (messageTarget) {
        const { view, projectId: pid, messageId } = messageTarget
        if (view === 'group') navigate({ to: '/p/$pid/group', params: { pid }, search: {}, hash: messageHash(messageId) })
        else navigate({ to: '/p/$pid/pm', params: { pid }, hash: messageHash(messageId) })
        return
      }
      if (item.kind === 'knowledge') {
        if (item.projectId) navigate({ to: '/p/$pid/knowledge', params: { pid: item.projectId } })
        return
      }
      if (item.kind === 'prototype' && item.prototypeId) navigate({ to: '/proto/$protoId', params: { protoId: item.prototypeId }, search: { task: item.taskId } })
      else if (item.taskId && item.projectId) navigate({ to: '/p/$pid/task/$tid', params: { pid: item.projectId, tid: item.taskId } })
      else if (firstTask && affected.length === 1) navigate({ to: '/p/$pid/task/$tid', params: { pid: firstTask.projectId, tid: firstTask.id } })
      else if (decisionId && item.projectId) navigate({ to: '/p/$pid/pm', params: { pid: item.projectId }, hash: decisionId })
      return
    }
    if (item.kind === 'budget' && actionId === 'settings' && item.projectId) {
      navigate({ to: '/p/$pid/settings', params: { pid: item.projectId } })
      return
    }
    // The refetch can remove this card before a per-call mutation callback runs.
    try {
      if (item.kind === 'knowledge') {
        if (!item.proposalId || (actionId !== 'approve' && actionId !== 'reject')) return
        await review.mutateAsync({ id: item.proposalId, verdict: actionId })
        recordHandled(displayItem, actionId === 'approve' ? '已写入' : '已忽略')
        toast.success(actionId === 'approve' ? '已批准，团队会提交到仓库' : '这条不写了')
      } else if (item.kind === 'failure' && actionId === 'retry' && item.taskId) {
        await act.mutateAsync({ taskId: item.taskId, action: 'retry' })
        recordHandled(displayItem, '已重试')
        toast.success(handledNotice)
      } else if (item.kind === 'merge' && actionId === 'merge' && item.taskId) {
        await act.mutateAsync({ taskId: item.taskId, action: 'merge' })
        recordHandled(displayItem, '已合并')
        toast.success(t('toast.merged', { task: item.taskId }))
      } else if (item.kind === 'prototype' && actionId === 'approve' && item.taskId) {
        await act.mutateAsync({ taskId: item.taskId, action: 'approve' })
        recordHandled(displayItem, '已批准')
        toast.success(t('toast.approved', { task: item.taskId }))
      } else if (item.kind === 'decision') {
        onDecisionPending?.(true)
        const optionLabel = decision?.options?.find(option => option.id === actionId)?.label ?? label(actionId)
        const result = await decide.mutateAsync({ decisionId: item.id.replace(/^decision:/, ''), optionId: actionId, label: optionLabel })
        const outcome = `已选择：${optionLabel ?? actionId}`
        recordHandled(decision?.kind === 'decision' ? { ...displayItem, decision } : displayItem, outcome, actionId)
        if (!result?.stepSkip) toast.success(investigationProposal ? outcome : handledNotice)
      } else {
        await resolve.mutateAsync(item.id)
        // Quota reminders move to 等待中 instead of going away.
        if (item.kind !== 'quota') recordHandled(displayItem, '已忽略')
        toast(item.kind === 'quota' ? '已移到等待中' : handledNotice)
      }
    } catch (error) {
      if (item.kind !== 'decision' || !decisionStepSkipError(error)) toast.error('处理未成功，请重试')
    } finally {
      if (decisionDetail) onDecisionPending?.(false)
    }
  }

  if (mode === 'list') {
    const heading = item.taskId && displayTitle?.startsWith(item.taskId) ? displayTitle.slice(item.taskId.length).trim() : displayTitle
    const meta = [source, item.taskId ?? (item.kind === 'knowledge' ? '提案' : undefined)].filter(Boolean).join('   ·   ')
    if (issue) return (
      <article className="inbox-row" data-tone={tone} data-read={!unread} aria-current={selected || undefined} onClick={event => { if (!(event.target as Element).closest('a, button:not(.inbox-card-select), [role=menuitem]')) onSelect?.() }}>
        <span className="inbox-row-icon" aria-hidden><TriangleAlert /></span>
        <h3 className="inbox-row-title" title={heading}>
          <button type="button" className="inbox-card-select" aria-pressed={selected} onClick={event => { event.stopPropagation(); onSelect?.() }}>{heading || '有一项需要查看的事项'}</button>
        </h3>
        <p className="inbox-row-meta">{[source, status ?? summary].filter(Boolean).join('  ·  ')}</p>
        <ChevronRight aria-hidden className="inbox-row-chevron" />
      </article>
    )
    return (
      <article className="inbox-card" data-tone={tone} data-read={!unread} data-mode="list" aria-current={selected || undefined} onClick={event => { if (!(event.target as Element).closest('a, button:not(.inbox-card-select), [role=menuitem]')) onSelect?.() }}>
        <span className="inbox-card-avatar">{owner ? <MemberAvatar bot={owner} size={36} still /> : <Icon aria-hidden />}{unread && <span className="inbox-unread-dot" aria-label="未读" />}</span>
        <div className="inbox-card-meta">
          <span className="inbox-project" title={meta}>{meta}</span>
          <div className="inbox-card-time">{validTime(item.at) && <TimeAgo at={item.at} />}</div>
        </div>
        <div className="inbox-card-title-row">
          <h3 className="inbox-card-title" title={heading}>
            <button type="button" className="inbox-card-select" aria-pressed={selected} onClick={event => { event.stopPropagation(); onSelect?.() }}>{heading || '有一项需要查看的事项'}</button>
          </h3>
          {status && <span className="inbox-status">{status}</span>}
        </div>
        {summary && <p className="inbox-card-summary" title={summary}>{summary}</p>}
      </article>
    )
  }

  if (mode === 'detail') {
    const availableDecisionActions = decisionResolved ? [] : decisionActions
    const isDanger = (id: string) => id === 'cancel' || id === 'disable'
    const normalDecisionActions = availableDecisionActions.filter(action => !isDanger(action.id))
    const mainDecisionAction = normalDecisionActions.find(action => action.primary) ?? normalDecisionActions[0]
    const decisionAction = (id: string) => ({
      busy: decide.isPending && decide.variables?.optionId === id,
      disabled: decisionLoading || (busy && decide.variables?.optionId !== id),
      onClick: () => run(id),
    })
    const allActions = [
      ...(canView && !inlineView ? [{ id: 'view', label: hasTaskLink && !messageTarget && item.kind !== 'prototype' ? '打开任务详情' : viewLabel, variant: 'ghost' as const }] : []),
      ...secondary.filter(action => action.id !== 'view').map(action => ({ id: action.id, label: action.label, variant: action.id === 'cancel' || action.id === 'disable' ? 'destructive' as const : 'secondary' as const })),
    ]
    const heading = decisionDetail ? title
      : item.taskId && displayTitle?.startsWith(item.taskId) ? displayTitle.slice(item.taskId.length).trim() : displayTitle
    const explanation = draftInfo?.summary || (!decisionDetail ? detail : '')
    const showExplanation = !!explanation && explanation !== summary && explanation !== (decision?.kind === 'decision' && decision.draft?.summary)
    const recommended = decision?.options?.find(option => option.recommended)
    const recommendation = summary && /^推荐[：:]/.test(summary) ? summary
      : recommended && `推荐：${recommended.label}`
    const subtitle = decisionDetail ? recommendation : summary
    const reading = <>
        {/* Cadora Inbox G10: the same reading order as the task page (W01) — state, title, summary, then who raised it. */}
        <header className="inbox-detail-head">
          <p className="inbox-detail-source"><span className="inbox-detail-pill">{decisionResolved ? '已处理' : status || '需要查看'}</span>{validTime(item.at) ? <TimeAgo at={item.at} /> : decisionDetail && '时间未知'}</p>
          <h2>{heading || '有一项需要查看的事项'}</h2>
          {subtitle && <p className="inbox-detail-summary">{subtitle}</p>}
          {item.taskId && <InboxTaskMeta taskId={item.taskId} projectId={item.projectId} />}
        </header>
        {decisionDetail && !decisionLoading && <InboxDecisionDetail decision={decision}
          detail={detail} choice={choice} chosenOptionId={chosenOptionId} resolved={decisionResolved}
          actions={decisionActions} pendingOption={decide.isPending ? decide.variables?.optionId : undefined}
          revealChoice={decide.isSuccess} onChoose={run} />}
        {owner && showExplanation && (
          <section className="inbox-detail-card" aria-label={`${owner.name}的说明`}>
            <p className="inbox-detail-card-head"><MemberAvatar bot={owner} size={24} still /><b>{owner.name}</b><span>{status}</span></p>
            <Markdown text={explanation} />
            {draftInfo && item.projectId && <Link to="/p/$pid/pm" params={{ pid: item.projectId }} hash={draftInfo.decisionId}>回到 PM 私聊</Link>}
          </section>
        )}
        {draftInfo?.journey?.text && (
          <section className="inbox-detail-section" aria-labelledby={`${detailsId}-journey`}>
            <h3 id={`${detailsId}-journey`}>做完后会这样走一遍，走通才算完成</h3>
            <JourneyBlock journey={draftInfo.journey} titled={false} />
          </section>
        )}
        {!!draftInfo?.tasks.length && (
          <section className="inbox-detail-section" aria-labelledby={`${detailsId}-tasks`}>
            <h3 id={`${detailsId}-tasks`}>确认后创建 {draftInfo.tasks.length} 个任务</h3>
            <ol className="inbox-detail-tasks">
              {draftInfo.tasks.map((task, index) => (
                <li key={index}><span>{String(index + 1).padStart(2, '0')}</span>{task.side && !task.title.startsWith(task.side) ? `${task.side}：` : ''}{task.title}{task.assignee && ` · ${task.assignee}`}</li>
              ))}
            </ol>
          </section>
        )}
        {((!owner && showExplanation) || (draftInfo && !draftInfo.tasks.length && draftInfo.detail) || affected.length > 0) && (
          <div className="inbox-card-details">
            {!owner && showExplanation && <Markdown text={explanation} />}
            {draftInfo && !draftInfo.tasks.length && draftInfo.detail && <Markdown text={replaceUtcWithBeijing(draftInfo.detail)} />}
            {draftInfo && item.projectId && !owner && (
              <Link to="/p/$pid/pm" params={{ pid: item.projectId }} hash={draftInfo.decisionId}>在 PM 私聊查看原草案</Link>
            )}
            {affected.map(task => (
              <Link key={task.id} to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.id }}>{task.id} {task.title}</Link>
            ))}
          </div>
        )}
        {item.taskId && <InboxTaskCriteria taskId={item.taskId} />}
        {item.taskId && <InboxTaskEvidence taskId={item.taskId} />}
      </>
    return (
      <article className="inbox-detail" data-tone={tone} data-decision-detail={decisionDetail || undefined} aria-busy={busy || reset.busy || decisionLoading || undefined}>
        {decisionDetail ? <div className="inbox-decision-reading" role="region" aria-label="决策内容" tabIndex={ownScroll ? 0 : undefined}>{reading}</div> : reading}
        {decisionDetail ? <footer className="inbox-detail-actions">
          <p className="inbox-detail-note">{decisionResolved ? '由 PM 按决策结果跟进' : '确认后由 PM 安排执行'}</p>
          {availableDecisionActions.filter(action => isDanger(action.id)).map(action => (
            <Action key={action.id} variant="destructive" {...decisionAction(action.id)}>{action.label}</Action>
          ))}
          {canView && !inlineView && <Action variant="ghost" onClick={() => run('view')}>{viewLabel}</Action>}
          <CardActions className="inbox-decision-actions" actions={normalDecisionActions.map(action => ({
            key: action.id,
            label: action.label,
            tone: action === mainDecisionAction ? 'primary' : undefined,
            ...decisionAction(action.id),
          }))} />
        </footer> : <footer className="inbox-detail-actions">
          {group === 'decisions' && owner && <p className="inbox-detail-note">处理后会通知项目组</p>}
          {allActions.map(action => (
            <Action key={action.id} variant={action.variant} disabled={action.id !== 'view' && (busy || decisionLoading)} onClick={() => run(action.id)}>{action.label}</Action>
          ))}
          {item.quotaTarget ? (
            <Action variant="primary" busy={reset.busy} disabled={busy} onClick={reset.onClick}>{reset.children}</Action>
          ) : showPrimary && primary && (
            <Action variant={primary.id === 'cancel' || primary.id === 'disable' ? 'destructive' : group || investigationProposal ? 'primary' : 'secondary'}
              busy={busy} disabled={decisionLoading} onClick={() => run(primary.id)}>{primaryLabel}</Action>
          )}
        </footer>}
      </article>
    )
  }

  return (
    <article className="inbox-card" data-tone={tone} data-read={!unread} aria-busy={busy || reset.busy || undefined}>
      {/* Cadora Iris card: kind icon in a square, then source · time, title, one-line summary, and a foot row
          with the status label and the actions. Same structure on every width. */}
      <span className="inbox-card-icon" aria-hidden><Icon /></span>
      <div className="inbox-card-meta">
        {source && <span className="inbox-project" title={source}>{source}</span>}
        <div className="inbox-card-time">
          {validTime(item.at) && <TimeAgo at={item.at} />}
        </div>
      </div>
      <InboxCardTitle title={title || '有一项需要查看的事项'} unread={unread} />
      {summary && <p className="inbox-card-summary" title={summary}>{summary}</p>}
      <div className="inbox-card-end">
        {status && <span className="inbox-status">{status}</span>}
        {investigationProposal && proposalActions ? (
          <div className="inbox-card-actions" data-proposal-align={alignActionsToEnd ? 'end' : 'start'}>
            {proposalActions.map(action => {
              const view = action.id === 'view'
              return (
                <Action key={action.id} size="responsive" variant={action === primary ? 'primary' : 'secondary'}
                  disabled={!view && busy} busy={!view && decide.isPending && decide.variables?.optionId === action.id}
                  aria-expanded={view && inlineView ? detailsOpen : undefined} aria-controls={view && inlineView ? detailsId : undefined}
                  onClick={() => run(action.id)}>{action.label}</Action>
              )
            })}
          </div>
        ) : (canView || showPrimary || item.quotaTarget) && (
          <div className="inbox-card-actions">
            {canView && (
              <Action size="compact" variant="ghost" onClick={() => run('view')} aria-expanded={inlineView ? detailsOpen : undefined} aria-controls={inlineView ? detailsId : undefined}>
                {viewLabel}
              </Action>
            )}
            {item.quotaTarget ? (
              <Action size="compact" variant="primary" busy={reset.busy} disabled={busy} onClick={reset.onClick}>{reset.children}</Action>
            ) : showPrimary && primary && (
              <Action size="compact" variant={primary.id === 'cancel' || primary.id === 'disable' ? 'destructive' : group ? 'primary' : 'secondary'}
                busy={busy} onClick={() => run(primary.id)}>{primaryLabel}</Action>
            )}
          </div>
        )}
      </div>
      <MotionFold open={detailsOpen} id={detailsId}>
        {inlineView && <div className="inbox-card-details">
          {(draftInfo?.summary || detail) && <Markdown text={draftInfo?.summary || detail} />}
          <JourneyBlock journey={draftInfo?.journey} />
          {!!draftInfo?.tasks.length && (
            <ol className="list-decimal ps-(--ui-space-20)">
              {draftInfo.tasks.map((task, index) => (
                <li key={index}>
                  {task.side && !task.title.startsWith(task.side) ? `${task.side}：` : ''}{task.title}
                  {task.assignee && ` · ${task.assignee}`}
                </li>
              ))}
            </ol>
          )}
          {draftInfo && !draftInfo.tasks.length && draftInfo.detail && <Markdown text={replaceUtcWithBeijing(draftInfo.detail)} />}
          {draftInfo && item.projectId && (
            <Link to="/p/$pid/pm" params={{ pid: item.projectId }} hash={draftInfo.decisionId}>
              在 PM 私聊查看原草案
            </Link>
          )}
          {affected.map(task => (
            <Link key={task.id} to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.id }}>
              {task.id} {task.title}
            </Link>
          ))}
          {!investigationProposal && secondary.length > 0 && (
            <div className="inbox-card-actions">
              {secondary.map(action => (
                <Action key={action.id} size="compact" variant={action.id === 'cancel' || action.id === 'disable' ? 'destructive' : 'secondary'}
                  disabled={busy || reset.busy} onClick={() => run(action.id)}>{action.label}</Action>
              ))}
            </div>
          )}
        </div>}
      </MotionFold>
    </article>
  )
}

/** The task behind an item: who works on it, which attempt, when it last moved. */
function InboxTaskMeta({ taskId, projectId }: { taskId: string; projectId?: string }) {
  const task = useTask(taskId)
  const bots = useBots(projectId ?? task.data?.projectId ?? '')
  const bot = bots.data?.find(item => item.id === task.data?.botId)
  if (!task.data) return null
  const attempt = task.data.execution?.attempt
  return (
    <p className="inbox-detail-meta">
      {bot && <MemberAvatar bot={bot} size={26} still />}
      {[bot?.name, attempt ? `第 ${attempt} 次运行` : undefined].filter(Boolean).join(' · ')}
      {task.data.updatedAt > 0 && <>{bot || attempt ? ' · ' : ''}<TimeAgo at={task.data.updatedAt} />更新</>}
    </p>
  )
}

/** Cadora Iris 验收详情: before/after screenshots (改动对比) and the run steps behind the verdict (B 20). */
function InboxTaskEvidence({ taskId }: { taskId: string }) {
  const task = useTask(taskId)
  const verification = useVerification(taskId)
  const [open, setOpen] = useState(false)
  if (!task.data) return null
  return (
    <>
      {verification.data && <div className="inbox-detail-section"><ShotCompare verification={verification.data} /></div>}
      <DirectoryRow icon={<ListChecks />} title="查看已验证项与运行记录" aria-haspopup="dialog" onClick={() => setOpen(true)} />
      <RunRecordSheet task={task.data} open={open} onOpenChange={setOpen} />
    </>
  )
}

function InboxTaskCriteria({ taskId }: { taskId: string }) {
  const task = useTask(taskId)
  const criteria = task.data?.criteria ?? []
  if (!criteria.length) return null
  return (
    <section className="inbox-detail-section" aria-label="验收标准">
      <h3>验收标准</h3>
      <CriteriaList criteria={criteria} />
    </section>
  )
}
