import { InboxAvatar } from '@/components/bot/avatar'
import { DesktopConversationHeader } from '@/components/layout/desktop-conversation-header'
import { MobileChatBar, MobileChatTitle } from '@/components/layout/mobile-chat-bar'
import { mobileChatActionsClassName } from '@/components/layout/conversation-header-styles'
import { MergeShots } from '@/components/task/verification-shots'
import { Markdown } from '@/components/chat/markdown'
import { useIsDesktop } from '@/lib/use-desktop'
import { ResetButton } from '@/components/engine-limit'
import { TaskChip } from '@/components/chat/thinking'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useState, useSyncExternalStore } from 'react'
import { cn } from 'cn'
import { Bot as BotIcon, Crown, BookOpen, Check, CheckCheck, ChevronDown, ChevronRight, ListFilter, RotateCw, TriangleAlert, Clock, Eye, GitPullRequest, HelpCircle, NotebookPen, Server, Wallet, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ListSkeleton, Pill, QueryView, Section, TimeAgo } from '@/components/common'
import { cardRowClass, ChatCard, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle } from '@/components/chat/card'
import { useAllBots, useDecide, useInbox, useMessages, useProjects, useResolveInbox, useReviewProposal, useSpaces, useTaskAction } from '@/lib/queries'
import { replaceUtcWithBeijing } from '@/lib/wait-reason'
import type { Bot, InboxItem, InboxKind, Message } from '@/lib/types'
import type { Tone } from '@/lib/status'
import { demoStorageKey } from '@/mock/config'

const kindMeta: Record<InboxKind, { tone: Tone; icon: typeof Eye }> = {
  failure: { tone: 'warning', icon: TriangleAlert },
  prototype: { tone: 'warning', icon: Eye },
  merge: { tone: 'success', icon: GitPullRequest },
  decision: { tone: 'warning', icon: HelpCircle },
  knowledge: { tone: 'info', icon: BookOpen },
  budget: { tone: 'warning', icon: Wallet },
  quota: { tone: 'info', icon: Zap },
  space: { tone: 'neutral', icon: Server },
  debt: { tone: 'neutral', icon: NotebookPen },
}

const HANDLED_KEY = demoStorageKey('cadora.inbox.handled')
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

const proposalLabels: Record<string, string> = { reject: '忽略', approve: '写入仓库' }

/** Who raised the item when no running bot is attached to it. */
const defaultSource: Partial<Record<InboxKind, string>> = { knowledge: 'PM', decision: 'PM' }

const DRAFT_QUESTION_RE = /^(?:「([^」]+)」)?按这个草案建\s*(\d+)\s*个任务吗[？?]?$/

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
  return { titleFromQuestion: m[1]?.trim() || undefined, count: Number(m[2]) }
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
      tasks = textDraft.tasks.map((task) => ({
        title: task.title,
        side: task.side,
        assignee: task.botName,
        criteria: task.criteria,
      }))
    } else if (raw?.tasks?.length) {
      tasks = raw.tasks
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
  const desktop = useIsDesktop('(min-width: 769px)')
  const inbox = useInbox()
  const bots = useAllBots()
  const activeBots = bots.data?.filter(bot => !bot.deleted && bot.currentTaskId)

  const handled = useHandled()
  const [selectedKind, setFilter] = useState<InboxKind | 'all'>('all')
  const [refreshing, setRefreshing] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(true)
  const items = inbox.data ?? []
  const pending = items.filter(item => !item.waiting).length
  const liveIds = new Set(items.map(item => item.id))
  // An id that came back (e.g. the same failure again) is pending again, not history.
  const history = handled.filter(h => !liveIds.has(h.item.id))
  const kinds = [...new Set([...items.map(i => i.kind), ...history.map(h => h.item.kind)])]
  const filter = selectedKind !== 'all' && kinds.includes(selectedKind) ? selectedKind : 'all'
  const shown = (kind: InboxKind) => filter === 'all' || filter === kind
  const refresh = async () => {
    setRefreshing(true)
    try { await inbox.refetch() } finally { setRefreshing(false) }
  }
  const sourceBot = (item: InboxItem) => activeBots?.find(b => b.projectId === item.projectId && b.currentTaskId === item.taskId)

  const content = (
    <div className={cn('flex-1 space-y-6 px-2 py-2 lg:px-6', desktop && 'max-lg:pb-[calc(6rem+env(safe-area-inset-bottom))]')}>
      <QueryView
        query={{ ...inbox, data: inbox.data && { items: inbox.data, history } }}
        isEmpty={data => !data.items.length && !data.history.length}
        loading={<ListSkeleton rows={4} avatar={false} />}
        empty={<EmptyState icon={<CheckCheck className="size-5" />} title={t('inbox.allClear')} detail={t('inbox.allClearDetail')} />}
      >
        {({ items: list, history }) => (
          <>
            {list.length === 0 && history.length > 0 && filter === 'all' && (
              <EmptyState icon={<CheckCheck className="size-5" />} title={t('inbox.allClear')} detail={t('inbox.allClearDetail')} />
            )}
            {[false, true].map(waiting => {
              const group = list.filter(item => !!item.waiting === waiting && shown(item.kind)).sort(newestFirst)
              return group.length > 0 && (
                <Section key={String(waiting)} className={waiting ? '' : 'max-[769px]:[&>div:first-child]:sr-only'} title={waiting ? '等待中' : '待处理'}>
                  <ul className="space-y-2">
                    {group.map(item => (
                      <li key={item.id}>
                        <InboxCard item={item} bot={sourceBot(item)} />
                      </li>
                    ))}
                  </ul>
                </Section>
              )
            })}
            <HandledSection
              entries={history.filter(h => shown(h.item.kind))}
              open={historyOpen}
              onToggle={() => setHistoryOpen(o => !o)}
            />
          </>
        )}
      </QueryView>
    </div>
  )
  const actions = (
    <>
      {desktop && pending > 0 && (
        <Pill tone="warning" icon={Clock} className="me-1 tabular-nums">
          {t('home.pending', { count: pending })}
        </Pill>
      )}
      <Button variant="ghost" size="icon-touch" className="order-last" aria-label="刷新" disabled={refreshing} onClick={refresh}>
        <RotateCw className={cn(refreshing && 'animate-spin motion-reduce:animate-none')} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-touch" aria-label={filter === 'all' ? '筛选' : `筛选：${t(`inbox.kind.${filter}`)}`} className="relative" />
          }
        >
          <ListFilter />
          {filter !== 'all' && <span aria-hidden className="absolute top-2.5 right-2.5 size-1.5 rounded-full bg-primary" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40">
          <DropdownMenuRadioGroup value={filter} onValueChange={(v) => setFilter(v as InboxKind | 'all')}>
            <DropdownMenuRadioItem closeOnClick value="all">全部</DropdownMenuRadioItem>
            {kinds.map(kind => (
              <DropdownMenuRadioItem closeOnClick key={kind} value={kind}>{t(`inbox.kind.${kind}`)}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
  const title = t('inbox.title')
  const subtitle = filter === 'all' ? '所有项目的待处理与已处理事项' : t(`inbox.kind.${filter}`)
  const mobileSubtitle = pending > 0
    ? [filter !== 'all' && subtitle, t('home.pending', { count: pending })].filter(Boolean).join(' · ')
    : subtitle
  return (
    <div className="flex min-h-svh flex-col">
      {desktop ? (
        <DesktopConversationHeader testId="inbox-bar" title={title} subtitle={subtitle} actions={actions} />
      ) : (
        <MobileChatBar testId="inbox-bar" back={{ label: t('nav.back'), to: '/' }}
          className="pt-safe sticky top-0 z-20" leading={<InboxAvatar size={36} />}
          title={<MobileChatTitle as="h1" title={title} subtitle={<span className="truncate">{mobileSubtitle}</span>} />}
          actions={<div className={mobileChatActionsClassName}>{actions}</div>}
        />
      )}
      {content}
    </div>
  )
}

/** Handled items, newest first, below everything still waiting on the user. */
function HandledSection({ entries, open, onToggle }: { entries: Handled[]; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const projects = useProjects()
  if (entries.length === 0) return null
  return (
    <section aria-label="已处理" className="space-y-2" data-testid="inbox-handled">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="-mx-1 flex min-h-11 w-[calc(100%+0.5rem)] items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span>已处理</span>
          <span className="tabular-nums">{entries.length}</span>
          <ChevronDown aria-hidden className={cn('ms-auto size-4 transition-transform motion-reduce:transition-none', !open && '-rotate-90')} />
        </button>
      </h2>
      {open && (
        <ul className="divide-y divide-border/60 rounded-2xl border border-border/60 bg-card">
          {entries.map(({ item, outcome, at }) => {
            const project = projects.data?.find(p => p.id === item.projectId)
            return (
              <li key={item.id} className="flex min-h-11 items-center gap-2 px-3 py-2.5 text-sm">
                <Check aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-muted-foreground" title={item.title}>{item.title}</p>
                  <p className="truncate text-xs text-muted-foreground/80">
                    {[project?.name ?? item.projectId, t(`inbox.kind.${item.kind}`)].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="text-xs font-medium text-foreground/70">{outcome}</span>
                  <TimeAgo at={at} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function InboxCard({ item, bot }: { item: InboxItem; bot?: Bot }) {
  const { t } = useTranslation()
  const projects = useProjects()
  const navigate = useNavigate()
  const act = useTaskAction(item.projectId)
  const decide = useDecide(item.projectId, item.taskId)
  const resolve = useResolveInbox()
  const review = useReviewProposal()
  const meta = kindMeta[item.kind]
  const spaces = useSpaces()
  const project = projects.data?.find((p) => p.id === item.projectId)
  // Space and quota items come from a machine rather than a project.
  const spaceId = item.quotaTarget?.spaceId ?? (item.kind === 'space' ? item.id.replace(/^space:/, '') : undefined)
  const space = spaceId ? spaces.data?.find(sp => sp.id === spaceId)?.name ?? spaceId : undefined
  const busy = act.isPending || decide.isPending || resolve.isPending || review.isPending
  const decisionId = item.kind === 'decision' ? item.id.replace(/^decision:/, '') : undefined
  const draftMeta = item.kind === 'decision' ? parseDraftQuestion(item.title) : null
  const isDraftDecision = !!(draftMeta && decisionId)
  const pmMessages = useMessages(item.projectId ? `pm:${item.projectId}` : '', isDraftDecision && !!item.projectId)
  const [draftOpen, setDraftOpen] = useState(false)
  const draftInfo = isDraftDecision
    ? resolveDraftInfo(decisionId, draftMeta.titleFromQuestion, pmMessages.data)
    : undefined
  const displayTitle = draftInfo && draftMeta ? formatDraftTitle(draftInfo, draftMeta.count) : item.title
  const displayItem = displayTitle !== item.title ? { ...item, title: displayTitle } : item

  const options = item.actions ?? []
  const label = (actionId: string) => options.find(a => a.id === actionId)?.label
  const run = (actionId: string) => {
    if (item.kind === 'knowledge') {
      if (actionId === 'view' && item.projectId) navigate({ to: '/p/$pid/knowledge', params: { pid: item.projectId } })
      else if (item.proposalId && (actionId === 'approve' || actionId === 'reject'))
        review.mutate({ id: item.proposalId, verdict: actionId }, {
          onSuccess: () => {
            recordHandled(displayItem, actionId === 'approve' ? '已写入' : '已忽略')
            toast.success(actionId === 'approve' ? '已批准，团队会提交到仓库' : '这条不写了')
          },
        })
      return
    }
    if (actionId === 'view') {
      if (item.kind === 'prototype' && item.prototypeId) navigate({ to: '/proto/$protoId', params: { protoId: item.prototypeId }, search: { task: item.taskId } })
      else if (item.taskId && item.projectId) navigate({ to: '/p/$pid/task/$tid', params: { pid: item.projectId, tid: item.taskId } })
      return
    }
    if (item.kind === 'budget' && actionId === 'settings' && item.projectId) {
      navigate({ to: '/p/$pid/settings', params: { pid: item.projectId } })
      return
    }
    if (item.kind === 'failure' && actionId === 'retry' && item.taskId) {
      act.mutate({ taskId: item.taskId, action: 'retry' }, {
        onSuccess: () => { recordHandled(displayItem, '已重试'); toast.success(t('toast.done')) },
      })
    } else if (item.kind === 'merge' && actionId === 'merge') {
      act.mutate({ taskId: item.taskId!, action: 'merge' }, { onSuccess: () => { recordHandled(displayItem, '已合并'); toast.success(t('toast.merged', { task: item.taskId })) } })
    } else if (item.kind === 'prototype' && actionId === 'approve') {
      act.mutate({ taskId: item.taskId!, action: 'approve' }, { onSuccess: () => { recordHandled(displayItem, '已批准'); toast.success(t('toast.approved', { task: item.taskId })) } })
    } else if (item.kind === 'decision') {
      decide.mutate({ decisionId: item.id.replace(/^decision:/, ''), optionId: actionId, label: label(actionId) }, {
        onSuccess: () => {
          recordHandled(displayItem, `已选择：${label(actionId) ?? actionId}`)
          if (actionId !== 'skip') toast.success(t('toast.done'))
        },
      })
    } else {
      resolve.mutate(item.id, {
        onSuccess: () => {
          // Quota reminders move to 等待中 instead of going away.
          if (item.kind !== 'quota') recordHandled(displayItem, '已忽略')
          toast(item.kind === 'quota' ? '已移到等待中' : t('toast.done'))
        },
      })
    }
  }

  // Heavy last: the primary action sits against the right edge (A-01), matching PM chat cards.
  // Proposals read as 忽略 / 写入仓库 so the in-place choice says where the text goes.
  const actions = [...options]
    .map(a => item.kind === 'knowledge' ? { ...a, label: proposalLabels[a.id] ?? a.label } : a)
    .sort((x, y) => Number(!!x.primary) - Number(!!y.primary))
  const source = bot?.name ?? defaultSource[item.kind] ?? (space && `空间 ${space}`)

  return (
    <ChatCard busy={busy} className="max-[769px]:rounded-xl max-[769px]:border-transparent max-[769px]:bg-transparent">
      <ChatCardText className="gap-1.5 px-3 pt-3 pb-2">
        <ChatCardMeta>
          <span className="size-2 rounded-full bg-warning" aria-hidden />
          {source === 'PM' ? <Crown className="size-4 text-warning"/> : <BotIcon className="size-4 text-info"/>}
          <Pill tone={meta.tone} icon={meta.icon}>
            {t(`inbox.kind.${item.kind}`)}
          </Pill>
          {(project || source) && (
            <span className="flex min-w-0 flex-1 basis-32 items-center gap-1 text-[13px] font-medium text-foreground" data-testid="inbox-source">
              {source && <span className="shrink-0 max-w-full [overflow-wrap:anywhere]">{source}</span>}
              {project && source && <span aria-hidden>·</span>}
              {project && (
                <Link
                  to="/p/$pid/group"
                  params={{ pid: project.id }}
                  title={project.name}
                  className="relative min-h-0! min-w-0 max-w-full truncate rounded-sm text-[13px] underline-offset-2 outline-none after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {project.name.split(' · ')[0]}
                </Link>
              )}

            </span>
          )}
          <TimeAgo at={item.at} className="ms-auto shrink-0" />
        </ChatCardMeta>
        <ChatCardTitle className="font-semibold">
          {item.taskId && item.projectId && <TaskChip id={item.taskId} onClick={(tid) => navigate({ to: '/p/$pid/task/$tid', params: {pid:item.projectId!,tid} })} />}
          {item.taskId && displayTitle.startsWith(item.taskId + ' ') ? displayTitle.slice(item.taskId.length + 1) : displayTitle}
        </ChatCardTitle>
        {item.kind === 'merge' && item.taskId && <MergeShots taskId={item.taskId} />}
        {item.detail && <div className="text-sm text-muted-foreground"><Markdown text={replaceUtcWithBeijing(item.detail)} /></div>}
        {draftInfo && draftMeta && (
          <div className="space-y-1.5 text-sm">
            <button
              type="button"
              aria-expanded={draftOpen}
              onClick={() => setDraftOpen((v) => !v)}
              className="flex min-h-8 items-center gap-1 rounded-md text-[13px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span>{draftOpen ? '收起草案内容' : `查看草案内容（${draftInfo.tasks.length || draftMeta.count} 个任务）`}</span>
              <ChevronDown aria-hidden className={cn('size-4 transition-transform motion-reduce:transition-none', draftOpen && 'rotate-180')} />
            </button>
            {draftOpen && (
              <div className="space-y-2 rounded-lg border bg-muted/35 px-3 py-2 text-muted-foreground [overflow-wrap:anywhere]">
                {draftInfo.summary && <p className="text-foreground">{draftInfo.summary}</p>}
                {draftInfo.tasks.length > 0 ? (
                  <ol className="space-y-1">
                    {draftInfo.tasks.map((task, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <span className="shrink-0 tabular-nums">{idx + 1}.</span>
                        <span className="min-w-0 flex-1 text-foreground">
                          {task.side && !task.title.startsWith(task.side) ? `${task.side}：${task.title}` : task.title}
                        </span>
                        {task.assignee && <span className="shrink-0 text-xs">{task.assignee}</span>}
                      </li>
                    ))}
                  </ol>
                ) : draftInfo.detail ? (
                  <Markdown text={replaceUtcWithBeijing(draftInfo.detail)} />
                ) : (
                  <p className="text-xs">暂无草案明细，可在 PM 私聊查看原草案。</p>
                )}
                {item.projectId && (
                  <Link
                    to="/p/$pid/pm"
                    params={{ pid: item.projectId }}
                    hash={draftInfo.decisionId}
                    className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    在 PM 私聊查看原草案
                    <ChevronRight aria-hidden className="size-3.5" />
                  </Link>
                )}
              </div>
            )}
          </div>
        )}
      </ChatCardText>
      {(actions.length > 0 || item.affectedTasks?.length || item.quotaTarget) && (
        <ChatCardInset className="px-3 pb-3">
          {item.affectedTasks?.map(task => (
            <Link key={task.id} className={cardRowClass} to="/p/$pid/task/$tid" params={{ pid: task.projectId, tid: task.id }}>
              <span className="shrink-0 font-mono text-foreground">{task.id}</span>
              <span className="min-w-0 flex-1 truncate" title={task.title}>{task.title}</span>
              <span className="shrink-0">{task.state === 'parked' ? '已挂起' : t(`taskState.${task.state}`)}</span>
              <ChevronRight className="size-4 shrink-0" aria-hidden />
            </Link>
          ))}
          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-3">
            {actions.map((a) => (
              <Button key={a.id} type="button" variant={a.primary && item.kind !== 'quota' ? 'default' : 'outline'} size="sm" className="relative min-h-8! h-auto max-w-full rounded-lg px-3 py-1 whitespace-normal [overflow-wrap:anywhere] text-[13px] after:absolute after:inset-x-0 after:-inset-y-1.5" disabled={busy} onClick={() => run(a.id)}>
                {a.label}
              </Button>
            ))}
            {item.quotaTarget && <ResetButton {...item.quotaTarget} />}
          </div>
        </ChatCardInset>
      )}
    </ChatCard>
  )
}
