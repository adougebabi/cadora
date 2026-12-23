import { MotionFold } from '@/components/common/motion-fold'
import { ApiError } from '@/lib/http'
import { staggerItem } from '@/lib/motion'
import { Chip } from '@/components/ui/chip'
import { PageTopBar, PageTopBarAction } from '@/components/layout/page-top-bar'
import { Action, ListRow, Text } from '@/components/patterns'
import { Markdown } from '@/components/chat/markdown'
import { useIsDesktop } from '@/lib/use-desktop'
import { useQuotaResetAction } from '@/lib/use-quota-reset-action'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Bell, Check, CheckCheck, ChevronDown, ChevronRight, CircleAlert, ClipboardCheck, GitMerge } from 'lucide-react'
import { EmptyState, ListSkeleton, QueryView, TimeAgo } from '@/components/common'
import { decisionStepSkipError, useDecide, useInbox, useMarkInboxRead, useMessages, useProjects, useResolveInbox, useReviewProposal, useTaskAction } from '@/lib/queries'
import { replaceUtcWithBeijing } from '@/lib/wait-reason'
import type { InboxItem, InboxKind, Message } from '@/lib/types'
import { inboxHistoryStorageKey } from '@/mock/config'
import { inboxMessageTarget, messageHash } from '@/lib/message-focus'
import { demoInboxHistory } from '@/lib/backend'
import type { InboxFilter } from '@/router'
import './inbox.css'

// 需你拍板 = 待审提案、决策卡、待确认的原型/合并；异常与卡住 = 失败（重试上限、已回退、卡住）、额度受限、
// 被打回或卡住的决策。节点离线、预算用完、欠账不属于这两组，收在下方「其他通知」，不混进分组卡片。
const decisionKinds = new Set<InboxKind>(['prototype', 'merge', 'decision', 'knowledge'])
const exceptionKinds = new Set<InboxKind>(['failure', 'quota'])

function exceptionStatus(item: InboxItem) {
  const copy = [item.title, item.detail].join(' ')
  if (/重试上限|[跑已]满\s*\d+\s*次|再给\s*\d+\s*次机会/.test(copy)) return '重试上限'
  if (/回退/.test(copy)) return '已回退'
  const rework = copy.match(/打回\s*(\d+)\s*次/)
  if (rework) return `已打回 ${rework[1]} 次`
  if (/卡住|阻塞|挂起|停在|暂停/.test(copy)) return '任务卡住'
}

function inboxGroup(item: InboxItem) {
  if (exceptionKinds.has(item.kind) || (item.kind === 'decision' && exceptionStatus(item))) return 'exceptions'
  if (decisionKinds.has(item.kind)) return 'decisions'
}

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
interface Handled { item: InboxItem; outcome: string; at: number }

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
function recordHandled(item: InboxItem, outcome: string) {
  const next = [{ item: { ...item, actions: [] }, outcome, at: Date.now() }, ...readHandled().filter(h => h.item.id !== item.id)].slice(0, HANDLED_LIMIT)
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
  return { decisionId, title, summary, tasks, detail }
}

function formatDraftTitle(info: DraftInfo, count: number): string {
  const label = info.title ? `${info.decisionId} · ${info.title}` : info.decisionId
  return `${label} · 建 ${count} 个任务吗？`
}

export default function InboxPage() {
  const { t } = useTranslation()
  // The tablet frame at 768px uses the mobile header with the original inbox list.
  const desktop = useIsDesktop('(min-width: 768px)')
  const desktopHeader = useIsDesktop('(min-width: 769px)')
  const inbox = useInbox()
  const storedHistory = useHandled()
  const { filter = 'all' } = useSearch({ from: '/inbox' })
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
  const [moreFilters, setMoreFilters] = useState(false)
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
    { id: 'decisions', title: '需你拍板 / 确认', items: decisions },
    { id: 'exceptions', title: '异常与卡住', items: exceptions },
  ] as const
  // PC and phone share one filter set, so every group has an entry on both ends.
  const filters = [
    { id: 'all', label: '全部', count: items.length + history.length },
    { id: 'decisions', label: '需你拍板', count: decisions.length },
    { id: 'exceptions', label: '异常与卡住', count: exceptions.length },
    { id: 'notices', label: '其他通知', count: notices.length },
    { id: 'handled', label: '已处理', count: history.length },
  ] as const
  const visibleGroups = groups.filter(group => (filter === 'all' || filter === group.id) && group.items.length > 0)
  const noticesOpen = noticesExpanded ?? !desktop
  const visibleNotices = (filter === 'notices' || (filter === 'all' && noticesOpen)) ? notices.length : 0
  const noticeOffset = visibleGroups.reduce((count, group) => count + group.items.length, 0)
  const filterCount = filters.find(item => item.id === filter)?.count ?? 0
  const showEmptyGroup = desktop && filter === 'all'
    ? !visibleGroups.length && !history.length && !notices.length
    : filterCount === 0
  const allCountDetail = `全部条目包含 ${history.length} 条已处理事项`
  const countsReady = inbox.data !== undefined
  const countKey = filters.map(({ count }) => count).join()
  const isRead = (item: InboxItem) => !!item.read || marked.has(item.id)
  const unread = items.filter(item => !isRead(item))

  useEffect(() => {
    const rail = filterRail.current
    const scroller = rail?.querySelector('[data-ui-chips]')
    if (!scroller) return
    const measure = () => setMoreFilters(scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 1)
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    scroller.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [countKey, countsReady])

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
    if (selectedFilter === next) return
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
    void navigate({ search: { filter: next === 'all' ? undefined : next }, replace: true })
    filterRail.current?.closest('main')?.scrollTo({ top: 0 })
  }

  const markReadAction = (
    <PageTopBarAction disabled={!unread.length || marked.size > 0} aria-busy={marked.size > 0} onClick={markAllRead}>
      {desktopHeader ? '全部标为已读' : <><CheckCheck aria-hidden />全部已读</>}
    </PageTopBarAction>
  )

  const filterChips = (
    <Chip fill className="inbox-filters lg:reading-width" label="筛选收件箱" value={selectedFilter} onChange={selectFilter}
      items={filters.map(({ id, label, count }) => ({
        value: id,
        label: <>{label}{countsReady && ` (${count})`}{id === 'all' && !desktop && countsReady && <span className="inbox-count-note">含已处理</span>}</>,
        title: id === 'all' && countsReady ? allCountDetail : undefined,
        'aria-description': id === 'all' && countsReady ? allCountDetail : undefined,
      }))} />
  )

  return (
    <div className="inbox-page">
      <div className="inbox-top">
        <PageTopBar
          desktop={desktopHeader}
          testId="inbox-bar"
          title="公共收件箱"
          subtitle="跨项目待你决策、验收与处理的事项"
          back="home"
          action={markReadAction}
        />
        <div ref={filterRail} className="inbox-filter-rail" data-more-filters={moreFilters}>
          {filterChips}
          {/* Cue that more filters sit past the right edge; it goes away once the row is scrolled to its end. */}
          {moreFilters && <span className="inbox-filter-more" data-scroll-hint="right" aria-hidden><ChevronRight /></span>}
        </div>
      </div>

      <div className="inbox-content lg:reading-width" aria-busy={filterPending}>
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
                  <h2 id={`inbox-group-${group.id}`}>{group.title} <span>({group.items.length})</span></h2>
                  <ul>
                    {group.items.map((item, index) => (
                      <li key={item.id} {...staggerItem(index + visibleGroups.slice(0, groupIndex).reduce((count, previous) => count + previous.items.length, 0))}>
                        <InboxCard item={item} unread={!isRead(item)} desktop={desktop} alignActionsToEnd={desktopHeader} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {showEmptyGroup && (
                <EmptyState icon={<CheckCheck />} title="这组没有待处理事项" />
              )}
              {(filter === 'all' || filter === 'notices') && notices.length > 0 && (
                <section aria-label="其他通知" className="inbox-group" data-testid="inbox-notices">
                  <InboxSectionTitle title="其他通知" count={notices.length} open={noticesOpen}
                    onToggle={filter === 'all' ? () => setNoticesExpanded(!noticesOpen) : undefined} />
                  <MotionFold open={filter === 'notices' || noticesOpen}>
                    <ul>
                      {notices.map((item, index) => (
                        <li key={item.id} {...staggerItem(visibleNotices ? noticeOffset + index : Infinity)}>
                          <InboxCard item={item} unread={!isRead(item)} desktop={desktop} alignActionsToEnd={desktopHeader} />
                        </li>
                      ))}
                    </ul>
                  </MotionFold>
                </section>
              )}
              {(filter === 'all' || filter === 'handled') && <HandledSection entries={history} desktop={desktop}
                staggerOffset={noticeOffset + visibleNotices} open={historyOpen} onToggle={filter === 'all' ? () => setHistoryOpen(open => !open) : undefined} />}
            </>
          )}
        </QueryView>
      </div>
    </div>
  )
}

function InboxSectionTitle({ title, count, open, onToggle }: { title: string; count: number; open: boolean; onToggle?: () => void }) {
  if (!onToggle) return <h2>{title} <span>({count})</span></h2>
  return (
    <h2>
      <button type="button" aria-expanded={open} onClick={onToggle} className="inbox-history-toggle">
        <span>{title}</span>
        <span className="tabular-nums">({count})</span>
        <ChevronDown aria-hidden className="inbox-history-chevron" />
      </button>
    </h2>
  )
}

/** Handled items, newest first, below everything still waiting on the user. */
function HandledSection({ entries, desktop, open, onToggle, staggerOffset }: { entries: Handled[]; desktop: boolean; open: boolean; onToggle?: () => void; staggerOffset: number }) {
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
            if (!desktop) return (
              <li key={item.id} {...motion}>
                <article className="inbox-card" data-tone="neutral" data-read="true">
                  <MobileCardHeading title={item.title} project={project?.name} summary={item.detail?.trim().split(/\r?\n/, 1)[0]} status={outcome} at={at} icon={<Check />} />
                </article>
              </li>
            )
            return (
              <ListRow
                as="li"
                key={item.id}
                {...motion}
                leading={<Check aria-hidden className="size-4 text-muted-foreground" />}
                label={<span title={item.title}>{item.title}</span>}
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

function InboxCardTitle({ title, unread }: { title: string; unread?: boolean }) {
  return (
    <div className="inbox-card-title-row">
      <h3 className="inbox-card-title" title={title}>{title}</h3>
      {unread && <span className="inbox-unread">未读</span>}
    </div>
  )
}

function MobileCardHeading({ title, project, summary, status, at, unread, icon }: {
  title: string
  project?: string
  summary?: string
  status?: string
  at: number
  unread?: boolean
  icon: ReactNode
}) {
  return (
    <div className="inbox-card-heading">
      <span className="inbox-card-icon" aria-hidden>{icon}</span>
      <div className="inbox-card-copy">
        <InboxCardTitle title={title} unread={unread} />
        {project && <p className="inbox-card-source" title={project}>{project}</p>}
        {summary && <p className="inbox-card-summary" title={summary}>{summary}</p>}
      </div>
      <div className="inbox-card-status">
        {status && <span title={status} className="inbox-mobile-status">{status}</span>}
        <div className="inbox-card-time">
          {validTime(at) && <TimeAgo at={at} />}
        </div>
      </div>
    </div>
  )
}

function InboxCard({ item, unread, desktop, alignActionsToEnd }: { item: InboxItem; unread: boolean; desktop: boolean; alignActionsToEnd: boolean }) {
  const { t } = useTranslation()
  const projects = useProjects()
  const navigate = useNavigate()
  const act = useTaskAction(item.projectId)
  const decide = useDecide(item.projectId, item.taskId)
  const resolve = useResolveInbox()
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

  const options = item.actions ?? []
  const operations = options.filter(action => action.id !== 'view')
  const primary = operations.find(action => action.primary) ?? operations[0]
  const investigationProposal = item.decisionKind === 'investigate_proposal'
  const secondary = operations.filter(action => item.quotaTarget || action !== primary)
  const primaryLabel = primary?.id === 'merge' ? '确认并合并' : primary?.id === 'approve' ? '确认通过'
    : primary?.id === 'retry' && status === '重试上限' ? '再给 2 次机会' : primary?.label
  const requiresTask = item.kind === 'merge' || item.kind === 'prototype' || primary?.id === 'retry'
  const showPrimary = !!primaryLabel && (!requiresTask || !!item.taskId)
  const hasTaskLink = !!(item.taskId && item.projectId) || affected.length === 1
  // Suggestions and plans open the chat message they were raised from, in that conversation.
  const messageTarget = inboxMessageTarget(item)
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
        toast.success(t('toast.done'))
      } else if (item.kind === 'merge' && actionId === 'merge' && item.taskId) {
        await act.mutateAsync({ taskId: item.taskId, action: 'merge' })
        recordHandled(displayItem, '已合并')
        toast.success(t('toast.merged', { task: item.taskId }))
      } else if (item.kind === 'prototype' && actionId === 'approve' && item.taskId) {
        await act.mutateAsync({ taskId: item.taskId, action: 'approve' })
        recordHandled(displayItem, '已批准')
        toast.success(t('toast.approved', { task: item.taskId }))
      } else if (item.kind === 'decision') {
        const optionLabel = label(actionId)
        const result = await decide.mutateAsync({ decisionId: item.id.replace(/^decision:/, ''), optionId: actionId, label: optionLabel })
        const outcome = `已选择：${optionLabel ?? actionId}`
        recordHandled(displayItem, outcome)
        if (!result?.stepSkip) toast.success(investigationProposal ? outcome : t('toast.done'))
      } else {
        await resolve.mutateAsync(item.id)
        // Quota reminders move to 等待中 instead of going away.
        if (item.kind !== 'quota') recordHandled(displayItem, '已忽略')
        toast(item.kind === 'quota' ? '已移到等待中' : t('toast.done'))
      }
    } catch (error) {
      if (item.kind !== 'decision' || !decisionStepSkipError(error)) toast.error('处理未成功，请重试')
    }
  }

  return (
    <article className="inbox-card" data-tone={tone} data-read={!unread} aria-busy={busy || reset.busy || undefined}>
      {desktop ? (
        <>
          <div className="inbox-card-meta">
            {projectName && <span className="inbox-project" title={projectName}>{projectName}</span>}
            {status && <span className="inbox-status"><Icon aria-hidden />{status}</span>}
            <div className="inbox-card-time">
              {validTime(item.at) && <TimeAgo at={item.at} />}
            </div>
          </div>
          <InboxCardTitle title={title || '有一项需要查看的事项'} unread={unread} />
        </>
      ) : (
        <MobileCardHeading title={title || '有一项需要查看的事项'} project={source}
          summary={summary} status={status} at={item.at} unread={unread} icon={<Icon />} />
      )}
      <div className="inbox-card-end">
        {desktop && summary && <p className="inbox-card-summary" title={summary}>{summary}</p>}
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
