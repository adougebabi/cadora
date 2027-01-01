import { groupRecords, compactCards, pmReadingMode } from '@/components/chat/presentation'
import { GroupTimeline } from './timeline'
import { MotionFold } from '@/components/common/motion-fold'
import { EmojiButton } from './emoji-picker'
import './layout.css'
import { Action, ModalDialog } from '@/components/patterns'
import { QuotaCard } from './quota-card'
import { useIsFrameDesktop } from '@/lib/use-desktop'
import { Component, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { AtSign, Bell, BookOpen, MessageSquare, Settings, Wrench, AlertCircle, ArrowDown, CornerDownRight, CodeXml, Plus, Send, Check, ChevronDown, ClipboardCheck, GitBranch, TriangleAlert, ChevronRight, CircleHelp, FileCheck2, ImageIcon, Link2, Loader2, RotateCw, XCircle } from 'lucide-react'
import { groupTaskLabel, taskStateMeta } from '@/lib/status'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Pill, TimeAgo } from '@/components/common'
import { MemberAvatar, InboxAvatar } from '@/components/bot/avatar'
import { isCodeDesign } from '@/components/design/card'
import { CardLabels } from '@/components/task/labels'
import { DesignChatCard, DesignProgress } from '@/components/design/chat-card'
import { TraceButton } from '@/components/task/trace'
import { ScreenshotThumb } from '@/components/task/screens'
import { decisionStepSkipError, useAllBots, useDecide, useMe, useProjects, useRetrySend, useSend, useTask, useTaskAction } from '@/lib/queries'
import { api } from '@/lib/backend'
import { CommitCard, DevelopmentCard } from './replies'
import { AcceptanceProgress, StructuredAcceptanceCard } from './acceptance-card'
import { isMergeConfirmation, MergeConfirmationCard } from './merge-confirmation-card'
import { acceptanceDecision, eligibleAcceptanceDecision, readAcceptance } from '@/lib/acceptance'
import { eventBubble, groupStatusUpdate, isUpdate, readableSpace, sameGroupStatusUpdates, sameUpdates } from './group-message'
import { GroupStatusUpdates } from './status-updates'
import { formatChatStatusText, replaceUtcWithBeijing } from '@/lib/wait-reason'
import { InlineMarkdown, Markdown } from './markdown'
import { MarkdownReferences } from './markdown-references'
import { StreamCaret, TaskChip, ThinkingLine } from './thinking'
import { currentThinkingStep, isThinking } from '@/lib/chat-progress'
import { MentionChip, mentionCapsule, messageReferences, useFreshReferences, type ReferenceContext } from './references'
import { InvestigationCard } from './investigation'
import { PlanCard } from './plan-card'
import { HandoffBar, WorkText, shortBotName } from './work-line'
import { ChatCard, ChatCardActions, ChatCardEyebrow, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, TaskCardHead, TaskRef, TaskRefChip, cardRowClass, chatCardMaxWidth, GroupChatLayout } from './card'
import { AttachNoticeBar, AttachTray, BubbleImages } from './images'
import { MentionCapsule, MentionPanel, useMentionListId, useMentionPicker } from './mention-picker'
import { JourneyBlock } from '@/components/common/journey'
import { canQuote, ComposerQuote, excerptKey, firstCoreSentence, messagePlainText, QuoteSource, SentQuote, quotePreview, useQuoteDrafts, useQuoteNavigation } from './quote'
import { openNewTask } from '@/components/task/new-task'
import { addImageFiles, restoredImageCount, restoreImages } from '@/lib/attach'
import { IMAGE_ACCEPT, MAX_IMAGES } from '@/lib/images'
import { EMPTY_PENDING, useAttachments } from '@/store/attachments'
import { EMPTY_OUTBOX, useOutbox } from '@/store/outbox'
import { useUi } from '@/store/ui'
import { displayState } from '@/lib/queue'
import type { Author, Bot, Task, DecisionCardMessage, DispatchItem, Message, PrototypeCardMessage, ResultCardMessage, TextMessage } from '@/lib/types'
import { stageBotId } from '@/lib/stage-bot'
import { readableDraftOutcome } from '@/lib/draft-outcome'
import { CardActions, type CardAction } from './card-actions'
import { EvidenceImage } from '@/components/common/evidence-image'

// ---------- authors ----------

function useBotLookup(projectId?: string) {
  const bots = useAllBots()
  const list = bots.data ?? []
  const pm = list.find((b) => b.role === 'pm' && b.projectId === projectId)
  return (author: Author | string): Bot | undefined => {
    if (typeof author !== 'string' || !author) return undefined
    if (author === 'pm') return pm
    if (author.startsWith('bot:')) return list.find((b) => b.id === author.slice(4))
    return list.find((b) => b.id === author)
  }
}

/** Avatar for any author; bots open their detail sheet when tapped. */
export function AuthorAvatar({ author, bot, completed, size = 32, still = true }: { completed?: boolean; author: Author; bot?: Bot; size?: number; still?: boolean }) {
  const { t } = useTranslation()
  const openBot = useUi((s) => s.openBot)
  if (author === 'system') return <span className="grid place-items-center rounded-full bg-muted text-muted-foreground" style={{ width: size, height: size }}><Bell className="size-4" aria-hidden /></span>
  if (author === 'inbox') return <InboxAvatar size={size} />
  if (!bot) return <span className="inline-block rounded-full bg-muted" style={{ width: size, height: size }} />
  return (
    <button data-slot="message-avatar" onClick={() => openBot(bot.id)} aria-label={t('bot.open', { name: bot.name })} className="relative rounded-full outline-none after:absolute after:inset-[-6px] max-lg:after:inset-y-0 max-lg:after:inset-x-[-7px] focus-visible:ring-3 focus-visible:ring-ring/50">
      <MemberAvatar bot={bot} completed={completed} size={size} still={still} />
    </button>
  )
}

export function Mention({ bot, you, own, bubble }: { bot?: Bot; you?: boolean; own?: boolean; bubble?: boolean }) {
  const { t } = useTranslation()
  const fresh = useFreshReferences()
  if (you) return <span className={mentionCapsule}>{t('chat.you')}</span>
  if (!bot) return null
  return <MentionChip bubble={bubble} bot={bot} own={own} onOpenChange={fresh} />
}

// ---------- list ----------

function scrollParent(el: HTMLElement | null): HTMLElement {
  // The group log owns its scroll position even before its messages overflow.
  const groupScroller = el?.closest<HTMLElement>('#group-chat-scroll')
  if (groupScroller) return groupScroller
  return el?.closest('main') ?? document.scrollingElement as HTMLElement
}

/**
 * Follow new messages only while the reader is at the bottom (ui-spec I-10): within 24px counts as following;
 * scrolling up stops following and shows a "back to bottom" button with the number of new messages.
 */
function useFollowBottom(
  anchor: React.RefObject<HTMLDivElement | null>,
  list: React.RefObject<HTMLOListElement | null>,
  key: string,
  count: number,
  enabled: boolean,
  forceBottomKey: string,
) {
  const following = useRef(true)
  // A jump in the list (quote, inbox focus) scrolls smoothly; until it ends, its own scroll events say
  // nothing about the reader being back at the bottom.
  const jumping = useRef(false)
  const jumpTimer = useRef<number | undefined>(undefined)
  const mountedAt = useRef(Date.now())
  const seen = useRef(count)
  const [unseen, setUnseen] = useState(0)
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const sc = scrollParent(anchor.current)
    const target: HTMLElement | Window = sc === document.scrollingElement ? window : sc
    let raf = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      if (jumping.current) return
      raf = requestAnimationFrame(() => {
        if (jumping.current) return
        // Right after mounting, scroll changes come from the page settling (route scroll reset, late
        // layout), not from the reader: hold the bottom instead of treating them as "scrolled up".
        if (following.current && Date.now() - mountedAt.current < 800) {
          if (sc.scrollHeight - sc.scrollTop - sc.clientHeight > 24) sc.scrollTo({ top: sc.scrollHeight, behavior: 'instant' })
          return
        }
        const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight <= 24
        following.current = atBottom
        setAway(!atBottom)
        if (atBottom) setUnseen(0)
      })
    }
    // The reader taking over the scroll stops following at once, before the next streamed chunk can pull the view
    // back down; the scroll handler above turns following back on when they return to the bottom.
    const release = () => {
      mountedAt.current = 0
      following.current = false
    }
    const onWheel = (e: WheelEvent) => e.deltaY < 0 && release()
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(e.key) && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) release()
    }
    let touchY = 0
    const onTouchStart = (e: TouchEvent) => { touchY = e.touches[0]?.clientY ?? 0 }
    const onTouchMove = (e: TouchEvent) => (e.touches[0]?.clientY ?? 0) > touchY + 4 && release()
    const onScrollEnd = () => {
      if (!jumping.current) return
      jumping.current = false
      onScroll()
    }
    target.addEventListener('scroll', onScroll, { passive: true })
    target.addEventListener('scrollend', onScrollEnd)
    window.addEventListener('chat-release-follow', release)
    target.addEventListener('wheel', onWheel as EventListener, { passive: true })
    target.addEventListener('touchstart', onTouchStart as EventListener, { passive: true })
    target.addEventListener('touchmove', onTouchMove as EventListener, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      target.removeEventListener('scroll', onScroll)
      target.removeEventListener('scrollend', onScrollEnd)
      window.removeEventListener('chat-release-follow', release)
      target.removeEventListener('wheel', onWheel as EventListener)
      target.removeEventListener('touchstart', onTouchStart as EventListener)
      target.removeEventListener('touchmove', onTouchMove as EventListener)
      window.removeEventListener('keydown', onKey)
      cancelAnimationFrame(raf)
    }
  }, [anchor, enabled])
  const toBottom = (behavior: ScrollBehavior) => {
    const sc = scrollParent(anchor.current)
    sc.scrollTo({ top: sc.scrollHeight, behavior })
  }
  useEffect(() => {
    if (!enabled || !forceBottomKey) return
    following.current = true
    toBottom('instant')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceBottomKey, enabled])
  useLayoutEffect(() => {
    if (!enabled) return
    if (following.current) toBottom('instant')
    else setUnseen((n) => n + Math.max(0, count - seen.current))
    seen.current = count
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, count, enabled])
  // Follow changes in content height and in the space available to the group log.
  useEffect(() => {
    if (!enabled || !list.current || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (following.current) toBottom('instant')
    })
    ro.observe(list.current)
    const groupScroller = list.current.closest('#group-chat-scroll')
    if (groupScroller) ro.observe(groupScroller)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, list])
  const jump = () => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    toBottom(reduce ? 'instant' : 'smooth')
    following.current = true
    setUnseen(0)
  }
  const release = useCallback(() => {
    mountedAt.current = 0
    following.current = false
    jumping.current = true
    window.clearTimeout(jumpTimer.current)
    // Browsers without scrollend: a smooth jump is over well within this.
    jumpTimer.current = window.setTimeout(() => { jumping.current = false }, 1000)
  }, [])
  useEffect(() => () => window.clearTimeout(jumpTimer.current), [])
  return { away: enabled && away, unseen, jump, release }
}

export function MessageList({
  directPm,
  messages: conversationMessages,
  tasks,
  projectId,
  onTaskClick,
  focusDecisionId,
  onFocusDecisionHandled,
  focusMessageId,
  onFocusMessageHandled,
  autoScroll = false,
  jumpOffset = 'bottom-24',
  groupLayout,
  filtered = false,
  quoteFrom,
}: {
  directPm?: Bot
  messages: Message[]
  /** The whole conversation, when `messages` is a filtered view: a reply still finds the message it quotes. */
  filtered?: boolean
  quoteFrom?: Message[]
  tasks?: Task[]
  projectId?: string
  onTaskClick?: (taskId: string) => void
  focusDecisionId?: string
  onFocusDecisionHandled?: () => void
  /** A message to bring into view once it renders (from the inbox's 查看详情); folded rows unfold first. */
  focusMessageId?: string
  onFocusMessageHandled?: () => void
  autoScroll?: boolean
  jumpOffset?: string
  groupLayout?: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const compact = !useIsFrameDesktop()
  const lookup = useBotLookup(projectId)
  const taskById = new Map(tasks?.map(task => [task.id, task]))
  const references = useMessageReferences({ taskById, lookup, projectId, onTaskClick })
  const retrySend = useRetrySend()
  const pinned = new Set((quoteFrom ?? conversationMessages).flatMap(m =>
    m.kind === 'text' && m.replyToMessageId ? [m.replyToMessageId] : []))
  const visibleMessages = conversationMessages.filter(m => m.kind !== 'progress' || isThinking(m))
  // Live thinking rows are pinned after the conversation timeline. Keep every
  // ordinary message in its existing order, and preserve the relative order
  // of concurrent bot rows.
  const messages = [
    ...visibleMessages.filter(m => m.kind !== 'progress'),
    ...visibleMessages.filter(isThinking),
  ]
  const end = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const [highlightedDecision, setHighlightedDecision] = useState<string | null>(null)
  const highlightTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(highlightTimer.current), [])
  const last = messages[messages.length - 1]
  let lastKey = last?.id ?? ''
  if (last?.kind === 'progress') {
    lastKey += `:${currentThinkingStep(last) ?? ''}`
  } else if (last?.kind === 'result' && last.acceptanceResult) {
    lastKey += `:${last.acceptanceResult.state}:${last.acceptanceResult.current ?? ''}`
  } else if (last?.kind === 'text') {
    lastKey += `:${last.localStatus ?? ''}:${last.text?.length ?? 0}:${last.streaming ?? ''}`
  }
  let latestSendingId = ''
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.kind === 'text' && m.author === 'user' && m.localStatus === 'sending') {
      latestSendingId = m.id
      break
    }
  }
  const follow = useFollowBottom(end, listRef, lastKey, messages.length, autoScroll, latestSendingId)
  const { release: releaseFollow } = follow
  const { highlightedQuote, locateQuote, locateMessage } = useQuoteNavigation(listRef, releaseFollow, scrollParent)
  const selectQuote = useQuoteDrafts((s) => s.select)
  const sentExcerpts = useQuoteDrafts((s) => s.sentExcerpts)
  const user = useMe().data?.user
  const quoteSources = new Map((quoteFrom ?? messages).filter(canQuote).map((m) => [m.id, m]))

  function buildQuote(message: Message, excerpt?: string) {
    const task = 'taskId' in message && message.taskId ? taskById.get(message.taskId) : undefined
    return quotePreview(message, lookup, user, excerpt, task)
  }

  function quoteMessage(message: Message, excerpt?: string, touch?: boolean) {
    selectQuote(message.conversationId, buildQuote(message, excerpt))
    if (!touch) document.getElementById(`composer-input-${message.conversationId}`)?.focus({ preventScroll: true })
  }

  function quoteSurface(message: Message) {
    if (!canQuote(message)) return
    return (bubble: ReactNode, fit?: boolean) => (
      <QuoteSource fit={fit} messageId={message.id} highlighted={highlightedQuote === message.id}
        onQuote={(touch) => quoteMessage(message, undefined, touch)}
        onQuoteExcerpt={(text) => quoteMessage(message, text)}
        onCopy={() => {
          const text = messagePlainText(message)
          navigator.clipboard?.writeText(text).then(() => toast.success('已复制'), () => toast.error('浏览器未允许读写剪贴板，请选中文字后手动复制'))
        }}
        onToTask={() => {
          const text = messagePlainText(message)
          const pid = projectId ?? message.conversationId.split(':')[1]
          const handled = pid && openNewTask(pid, firstCoreSentence(text).slice(0, 120), text)
          if (!handled) toast.success('已存成新建任务草稿，在项目群点「新建任务」继续')
        }}>
        {bubble}
      </QuoteSource>
    )
  }

  function renderSentQuote(message: Message) {
    const replyTo = message.kind === 'text' ? message.replyToMessageId : message.kind === 'event' && message.unavailable ? message.ackOf : undefined
    if (!replyTo) return
    const source = quoteSources.get(replyTo)
    const excerpt = message.kind === 'text' ? sentExcerpts[excerptKey(message.conversationId, replyTo, message.text)] : undefined
    const quote = source?.conversationId === message.conversationId ? buildQuote(source, excerpt) : undefined
    return <SentQuote quote={quote} onLocate={() => locateQuote(replyTo)} />
  }

  const isDirectPm = messages.some((m) => m.conversationId?.startsWith('pm:'))
  const jumpToDecision = useCallback((decisionId: string) => {
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(decisionId)
      : decisionId.replace(/["\\]/g, '\\$&')
    const target = listRef.current?.querySelector<HTMLElement>(`[data-decision-card="${escaped}"]`)
    if (!target) {
      if (projectId && !isDirectPm) {
        void navigate({ to: '/p/$pid/pm', params: { pid: projectId }, hash: decisionId })
      }
      return false
    }
    releaseFollow()
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'center', inline: 'nearest' })
    window.clearTimeout(highlightTimer.current)
    setHighlightedDecision(decisionId)
    highlightTimer.current = window.setTimeout(() => setHighlightedDecision(null), 1800)
    return true
  }, [isDirectPm, navigate, projectId, releaseFollow])
  useEffect(() => {
    if (!focusDecisionId) return
    if (jumpToDecision(focusDecisionId)) onFocusDecisionHandled?.()
  }, [focusDecisionId, jumpToDecision, messages.length, onFocusDecisionHandled])
  const focusTarget = focusMessageId ? conversationMessages.find(m => m.id === focusMessageId) : undefined
  const focusDecision = focusTarget && 'decisionId' in focusTarget ? focusTarget.decisionId : undefined
  const focusRendered = !!focusTarget
  useEffect(() => {
    if (!focusMessageId || !focusRendered) return
    // Wait a frame so rows rendered with this batch of messages are in the DOM before measuring.
    const frame = window.requestAnimationFrame(() => {
      if (!locateMessage(focusMessageId)) return
      if (focusDecision) {
        window.clearTimeout(highlightTimer.current)
        setHighlightedDecision(focusDecision)
        highlightTimer.current = window.setTimeout(() => setHighlightedDecision(null), 1800)
      }
      onFocusMessageHandled?.()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focusMessageId, focusRendered, focusDecision, locateMessage, messages.length, onFocusMessageHandled])
  // Newest design version per task in this conversation: older design cards fold to one line (T-131).
  const latestDesign = new Map<string, number>()
  for (const m of messages) {
    if (m.kind !== 'prototype') continue
    const key = `${m.conversationId}|${m.taskId}`
    latestDesign.set(key, Math.max(latestDesign.get(key) ?? 0, m.version))
  }

  return (
    <GroupChatLayout.Provider value={!!groupLayout}>
    <MarkdownReferences.Provider value={references.standard}>
    {groupLayout && groupRecords && <GroupTimeline list={listRef} messages={messages} tasks={tasks} release={releaseFollow} />}
    <ol ref={listRef} role="log" className={cn('quote-log space-y-1 py-5', groupLayout ? 'group-chat-column' : 'chat-column-inset')} aria-live="polite">
      {messages.map((m, i) => {
        const prev = messages[i - 1]
        const group = typeof m.conversationId === 'string' && m.conversationId.startsWith('group:')
        const newDay = group && prev && Number.isFinite(m.at) && Number.isFinite(prev.at) &&
          new Date(prev.at).toDateString() !== new Date(m.at).toDateString()
        const previousUpdate = groupStatusUpdate(prev, groupRecords)
        const update = groupStatusUpdate(m, groupRecords)
        if (update) {
          if (sameGroupStatusUpdates(previousUpdate, update)) return null
          const updates = [update]
          let j = i + 1
          let next = groupStatusUpdate(messages[j], groupRecords)
          while (next && sameGroupStatusUpdates(update, next)) {
            updates.push(next)
            next = groupStatusUpdate(messages[++j], groupRecords)
          }
          return (
            <li key={m.id} data-message-id={m.id} className="pt-2">
              {newDay && <DaySeparator at={m.at} />}
              <MarkdownReferences.Provider value={references.status}>
                <GroupStatusUpdates filtered={filtered} tasks={taskById} pinned={pinned} updates={updates} lookup={lookup} releaseFollow={releaseFollow}
                  avatar={(author, bot, size) => <AuthorAvatar author={author} bot={bot} size={size} />} />
              </MarkdownReferences.Provider>
            </li>
          )
        }
        if (!group && sameUpdates(prev, m)) return null
        if (!group && sameUpdates(m, messages[i + 1])) {
          let end = i + 2
          while (sameUpdates(m, messages[end])) end++
          return <li key={m.id} data-message-id={m.id} className="pt-2">
            {newDay && <DaySeparator at={m.at} />}
            <details className="group/updates">
              <summary className={cn('ms-(--ui-space-40) flex min-h-11 cursor-pointer items-center gap-1 rounded-full px-3 text-xs text-muted-foreground hover:bg-muted', chatCardMaxWidth)}>
                {end - i} 条状态更新
                <ChevronDown className="size-3.5 group-open/updates:rotate-180" aria-hidden />
              </summary>
              <div className="space-y-2">
                {messages.slice(i, end).map((update, j) => {
                  const prevUpdate = j ? messages[i + j - 1] : undefined
                  const sameUpdateAuthor = !!prevUpdate && (prevUpdate.author === update.author ||
                    (group && !!lookup(update.author) && lookup(update.author) === lookup(prevUpdate.author)))
                  return (
                    <MarkdownReferences.Provider key={update.id} value={group ? references.bubble : references.standard}>
                      <div data-folded-message-id={update.id}>
                        <MessageBoundary message={update}>
                          <MessageRow quoteSurface={quoteSurface(update)} {...{directPm, compact, taskById, lookup, onTaskClick, highlightedDecision}} message={update}
                            showHead={!sameUpdateAuthor} onRetry={retrySend} onDecisionClick={jumpToDecision} quote={renderSentQuote(update)} />
                        </MessageBoundary>
                      </div>
                    </MarkdownReferences.Provider>
                  )
                })}
              </div>
            </details>
          </li>
        }
        // The thinking line carries no name head, so whatever follows it starts a new run (ui-spec.md §3).
        const mergeConfirmation = m.kind === 'result' && isMergeConfirmation(m)
        const acceptanceHead = group && m.kind === 'result' && !mergeConfirmation && !m.actions?.length && (m.acceptanceResult || m.acceptance)
        // Earlier merge cards stored the report on the verification message for the same run.
        const runId = mergeConfirmation && !m.acceptanceResult ? m.unverifiedMerge?.runId : undefined
        const taskId = mergeConfirmation ? m.taskId : undefined
        const verification = runId && messages.find(candidate => candidate.kind === 'result' &&
          candidate.taskId === taskId && candidate.acceptanceResult?.runId === runId)
        const message = m.kind === 'result' && verification && verification.kind === 'result'
          ? { ...m, acceptanceResult: verification.acceptanceResult }
          : m
        const isGroupBubble = (msg?: Message) => msg?.kind === 'text' || msg?.kind === 'event'
        const sameBot = group && isGroupBubble(m) && isGroupBubble(prev) && prev.author !== m.author &&
          !!lookup(m.author) && lookup(m.author) === lookup(prev.author)
        // Only join a decision to an immediately preceding explanation for the same task.
        const followup = compactCards && m.kind === 'decision' && !m.draft && !m.draftId &&
          prev?.kind === 'text' && !previousUpdate && !prev.retry && !prev.streaming &&
          prev.conversationId === m.conversationId && prev.author === m.author &&
          !!m.taskId && prev.taskId === m.taskId && m.at >= prev.at && m.at - prev.at < 60_000 &&
          new Date(m.at).toDateString() === new Date(prev.at).toDateString()
        const firstOfRun = !!acceptanceHead || (m.kind === 'decision' && m.conversationId?.startsWith('pm:')) || !prev || (group ? !!previousUpdate : sameUpdates(messages[i - 2], prev)) || newDay || (prev.author !== m.author && !sameBot) || prev.kind === 'progress' ||
          (!compact && !group && (m.kind === 'dispatch' || prev.kind === 'event' || m.at - prev.at > 10 * 60_000))
        return (
          <li
            key={m.id}
            data-message-id={m.id}
            data-decision-followup={followup || undefined}
            data-send-status={m.kind === 'text' ? m.localStatus : undefined}
            className={firstOfRun && i > 0 && !isUpdate(prev) ? 'pt-3' : undefined}
          >
            <MarkdownReferences.Provider value={group && (m.kind === 'event' || (m.kind === 'text' && !m.retry)) ? references.bubble : references.standard}>
              <MessageBoundary message={m}>
                {newDay && <DaySeparator at={m.at} />}
                <MessageRow
                  quoteSurface={quoteSurface(m)}
                  directPm={directPm}
                  compact={compact}
                  message={message}
                  taskById={taskById}
                  lookup={lookup}
                  showHead={firstOfRun && !followup}
                  onTaskClick={onTaskClick}
                  onQuote={canQuote(message) ? () => quoteMessage(message) : undefined}
                  onDecisionClick={jumpToDecision}
                  highlightedDecision={highlightedDecision}
                  onRetry={retrySend}
                  quote={renderSentQuote(m)}
                  newerDesign={m.kind === 'prototype' ? latestDesign.get(`${m.conversationId}|${m.taskId}`) : undefined}
                />
              </MessageBoundary>
            </MarkdownReferences.Provider>
          </li>
        )
      })}
      <div ref={end} className="h-px [overflow-anchor:auto]" />
    </ol>
    {follow.away && (
      <div className={cn('pointer-events-none sticky z-10 flex justify-center', jumpOffset)}>
        <div className="pointer-events-auto rounded-(--ui-radius-control) border bg-popover shadow-sm">
          <Action variant="ghost" size="compact" className={compactCards && !follow.unseen ? "lc-return" : undefined} title={compactCards && !follow.unseen ? t("chat.toBottom") : undefined} onClick={follow.jump}>
            <ArrowDown />
            {follow.unseen > 0 ? t('chat.newMessages', { count: follow.unseen }) : t('chat.toBottom')}
          </Action>
        </div>
      </div>
    )}
    </MarkdownReferences.Provider>
    </GroupChatLayout.Provider>
  )
}

/** Message text references for one list: bots of this project are matched first when names repeat. */
function useMessageReferences({ projectId, ...rest }: Omit<ReferenceContext, 'bots' | 'repo' | 'onOpenChange'> & { projectId?: string }) {
  const all = useAllBots().data ?? []
  const repo = useProjects().data?.find(p => p.id === projectId)?.repo
  const onOpenChange = useFreshReferences(projectId)
  const bots = projectId ? [...all.filter(b => b.projectId === projectId), ...all.filter(b => b.projectId !== projectId)] : all
  const context = { ...rest, projectId, bots, repo, onOpenChange }
  const bubble = messageReferences(context, true)
  return { standard: messageReferences(context), bubble, status: bubble }
}

/** Delayed spinner for slow sends so fast (<250ms) sends stay visually quiet (ui-spec C-06). */
function SendingIndicator() {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(true), 250)
    return () => window.clearTimeout(id)
  }, [])
  if (!visible) return null
  return (
    <span className="inline-flex shrink-0 items-center pb-2 text-muted-foreground" aria-label={t('chat.sending')}>
      <Loader2 className="size-3.5 animate-spin" aria-hidden />
    </span>
  )
}

function DaySeparator({ at }: { at: number }) {
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return null
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(new Date()) - day(date)) / 86_400_000)
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const label = diff === 0 ? '今天' : diff === 1 ? '昨天' : date.toLocaleDateString('zh-CN', { dateStyle: 'long' })
  return (
    <div className="mb-(--ui-space-20) flex items-center gap-(--ui-space-16) text-(length:--ui-text-3) leading-[17px] text-(--iris-muted) before:h-px before:flex-1 before:bg-(--ui-seam) after:h-px after:flex-1 after:bg-(--ui-seam)">
      <time dateTime={date.toISOString()} title={time}>{label}</time>
    </div>
  )
}

function UnavailableMessage() {
  return <p className="py-2 ps-10 text-(length:--ui-text-detail) text-muted-foreground">这条消息无法显示</p>
}

class MessageBoundary extends Component<{ message: Message; children: ReactNode }> {
  state = { failed: false, message: this.props.message }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  static getDerivedStateFromProps({ message }: { message: Message }, state: { message: Message }) {
    return message === state.message ? null : { message, failed: false }
  }

  componentDidCatch(error: unknown) {
    console.error('[chat-message]', this.props.message.id, error)
  }

  render() {
    return this.state.failed ? <UnavailableMessage /> : this.props.children
  }
}

function MessageRow({
  directPm,
  compact,
  message,
  taskById,
  lookup,
  showHead,
  onTaskClick,
  onQuote,
  onDecisionClick,
  highlightedDecision,
  onRetry,
  quote,
  quoteSurface,
  newerDesign,
}: {
  directPm?: Bot
  compact: boolean
  message: Message
  taskById: Map<string, Task>
  lookup: (a: string) => Bot | undefined
  showHead: boolean
  onTaskClick?: (id: string) => void
  onQuote?: () => void
  onDecisionClick?: (id: string) => void
  highlightedDecision?: string | null
  onRetry?: RetryFn
  quote?: ReactNode
  quoteSurface?: (bubble: ReactNode, fit?: boolean) => ReactNode
  /** Newest version of this design in the conversation (prototype cards only). */
  newerDesign?: number
}) {
  const { t } = useTranslation()
  const renderSurface = (bubble: ReactNode, fit?: boolean) => quoteSurface ? quoteSurface(bubble, fit) : bubble
  const resultTask = message.kind === 'result' ? taskById.get(message.taskId) : undefined
  const legacyRun = message.kind === 'result' && message.conversationId?.startsWith('group:') && !message.actions?.length
    ? eligibleAcceptanceDecision(message)?.runId : undefined
  const legacyTask = useTask(resultTask?.id ?? '', !!legacyRun && resultTask?.state === 'awaiting_merge' && !resultTask.acceptanceResult).data
  if (!message.kind || !message.author || !message.conversationId ||
      ((message.kind === 'text' || message.kind === 'event') && typeof message.text !== 'string')) {
    return <UnavailableMessage />
  }
  const group = message.conversationId?.startsWith('group:')
  const source = message.kind === 'event' && (group || message.conversationId.startsWith('pm:')) ? eventBubble(message) : readableDraftOutcome(message)
  const m = source.kind === 'text' && source.author !== 'user'
    ? { ...source, text: formatChatStatusText(readableSpace(source.text)), detail: source.detail && replaceUtcWithBeijing(readableSpace(source.detail)) }
    : source
  const bot = lookup(m.author)
  const task = 'taskId' in m && m.taskId ? taskById.get(m.taskId) : undefined
  if (m.kind === 'event') {
    return (
      <div className={cn(quoteSurface && 'quote-bot-lane')}>{renderSurface(<div className="flex items-center justify-center gap-2 py-1 before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        <p className="max-w-[85%] rounded-full border px-2.5 py-1 text-center text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <InlineMarkdown text={m.text} />
        </p>
      </div>)}</div>
    )
  }
  if (m.author === 'user' && m.kind === 'text') {
    const target = m.to ? lookup(m.to) : undefined
    const failed = m.localStatus === 'failed'
    const sending = m.localStatus === 'sending'
    const images = m.images ?? []
    const noVision =
      failed &&
      images.length > 0 &&
      (m.localErrorCode === 'IMAGES_UNSUPPORTED' || m.localErrorCode === 'ENDPOINT_IMAGES_UNSUPPORTED')
    const draftDecisionId = !m.taskId
      ? (m.decisionId && m.text.startsWith(`${m.decisionId} 选了「`)
          ? m.decisionId
          : m.text.match(/^(D-\d+) 选了「/)?.[1])
      : undefined
    const prefix = draftDecisionId
      ? draftDecisionId + ' '
      : group && m.taskId && m.text?.startsWith(m.taskId + ' ')
        ? m.taskId + ' '
        : ''
    const reference = draftDecisionId
      ? <DraftRef id={draftDecisionId} own={!failed && !quote} onClick={onDecisionClick} />
      : m.taskId && <TaskChip id={m.taskId} task={task} bot={task && stageBotId(task) ? lookup(stageBotId(task)!) : undefined} onClick={onTaskClick} />
    const mention = target && <Mention bot={target} own={!failed && !quote} />
    const hasText = m.text.trim() !== '' || !!m.detail || !!target
    return (
      <div className="quote-own-lane flex flex-col items-end gap-1.5">
        <div className="flex min-w-0 max-w-[86%] items-end gap-2 sm:max-w-[80%] lg:max-w-xl">
          {sending && <SendingIndicator />}
          {renderSurface(<ChatCard
            bubble
            busy={sending}
            className={cn(
              group ? 'rounded-(--ui-radius-card) text-(length:--ui-text-chat) leading-[21px]' : 'rounded-(--ui-radius-bubble) text-(length:--ui-text-chat) leading-[22px]',
              failed
                ? 'border border-[color-mix(in_oklch,var(--destructive)_35%,var(--border))] bg-card text-foreground'
                : 'border-0 bg-(--ui-user-bubble) text-(--ui-ink-1)',
            )}
          >
            {quote && <div className="min-w-0 px-1.5 pt-1.5">{quote}</div>}
            {images.length > 0 && <BubbleImages images={images} tone="card" />}
            {hasText && (
              <div className={cn(group ? 'px-(--ui-space-14)' : 'px-(--ui-space-16)', images.length > 0 ? 'pt-0.5 pb-(--ui-space-12)' : 'py-(--ui-space-12)')}>
                <MessageBody message={m} compact={compact}>
                  <Markdown
                    text={prefix ? m.text.slice(prefix.length) : m.text}
                    tone="card"
                    lead={prefix ? (draftDecisionId ? <span className="-mr-1">{mention}{mention && ' '}{reference}{' '}</span> : <>{mention}{mention && ' '}{reference}</>) : mention}
                    trail={!prefix && reference}
                  />
                </MessageBody>
              </div>
            )}
          </ChatCard>)}
        </div>
        {noVision && <NoVisionActions m={m} onRetry={onRetry} />}
        {failed && m.taskId && (
          <p role="alert" className="flex max-w-[86%] items-start gap-1 text-xs text-destructive [overflow-wrap:anywhere] sm:max-w-[80%] lg:max-w-xl">
            <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
            操作失败，{m.localError}
          </p>
        )}
        {failed && !m.taskId && !noVision && (
          <div role="alert" className="flex max-w-[86%] flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs text-destructive sm:max-w-[80%] lg:max-w-xl">
            <span className="inline-flex items-center gap-1">
              <AlertCircle className="size-3.5 shrink-0" aria-hidden />
              <span>{m.localError ? t('chat.sendFailedReason', { reason: m.localError }) : t('chat.sendFailed')}</span>
            </span>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onRetry?.(m.conversationId, m.id)}
            >
              <RotateCw data-icon="inline-start" className="size-3.5" aria-hidden />
              {t('chat.retrySend')}
            </Button>
          </div>
        )}
      </div>
    )
  }
  const direct = m.conversationId?.startsWith('pm:')
  const headerBot = directPm && (m.author === 'pm' || m.author.replace(/^bot:/, '') === directPm.id) ? directPm : bot
  const groupText = (group || direct) && m.kind === 'text' && !m.retry
  const role = m.author === 'pm' || headerBot?.role === 'pm' ? '需求统筹' : headerBot && t(`role.${headerBot.role}`) + '智能体'
  const pmHead = direct && (m.author === 'pm' || headerBot?.role === 'pm')
  const framed = direct && m.kind === 'decision'
  const mergeConfirmation = m.kind === 'result' && isMergeConfirmation(m)
  const decisionResult = m.kind === 'result' ? acceptanceDecision(m, task?.acceptanceResult ? task : legacyTask ?? task) : undefined
  const acceptance = group && m.kind === 'result' && !mergeConfirmation && !m.actions?.length
    ? m.acceptanceResult?.state ?? (m.acceptance && m.outcome === 'pass' ? 'passed' : undefined) : undefined
  const development = group && m.kind === 'result' && (m.development || m.commit)
  const planMatch = m.kind === 'result' && m.phase === 'result' && m.outcome === 'info'
    ? m.headline.match(/^(?:T-\d+ .* )?方案 v(\d+)\b/)
    : null
  const planVersion = m.kind === 'result' ? m.planVersion ?? (planMatch ? Number(planMatch[1]) : undefined) : undefined
  const isPlanCard = m.kind === 'result' && (planVersion != null ||
    (task?.kind === 'plan' && m.actions?.some(action => action.id === 'approve')))
  const reportRole = group && (m.kind === 'investigation' ? role : isPlanCard ? '架构设计' : undefined)
  const pmRow = direct && pmReadingMode
  const attributed = pmRow === 'full' && (m.kind === 'investigation' ||
    (m.kind === 'text' && m.author.startsWith('bot:') && !pmHead && !m.retry))
  const head = showHead || isPlanCard || attributed || (group && m.kind === 'investigation')
  const avatarSize = group ? (compact ? 32 : 40) : attributed ? 22 : pmRow ? (compact ? 29 : 36) : direct ? 44 : 32
  const quota = group && m.kind === 'text' ? m.quota : undefined
  const hasCard = m.kind === 'text'
    ? !!quota || !!(!compact && m.retry && m.taskId)
    : !(compact && !framed && m.kind === 'decision' && m.resolved && (group || !m.chosen))
  const width = group ? undefined : hasCard ? chatCardMaxWidth : compact ? 'max-w-[85%]' : 'max-w-[88%] lg:max-w-xl'
  const dispatch = group && (m.kind === 'dispatch' || m.kind === 'dispatch_batch') && m.author === 'pm'
  const name = m.author === 'system' ? '系统' : m.author === 'inbox' ? t('role.inbox') : bot?.name ?? (m.author === 'pm' ? 'PM Bot' : m.author.replace(/^bot:/, ''))
  if (m.kind === 'progress') return <ThinkingLine group={group} step={currentThinkingStep(m)} bot={headerBot} name={headerBot?.name ?? name} />
  return (
    <div data-pm-row={pmRow ? (attributed ? 'source' : 'reply') : undefined}
      className={group ? 'chat-bot-row flex' : 'flex gap-(--ui-space-14)'}>
      <div className={group ? 'chat-bot-avatar shrink-0' : 'w-11 shrink-0'}>{head && !decisionResult && <div className={acceptance ? 'relative flex w-fit' : 'contents'}>
        <span className="relative flex w-fit">
          <AuthorAvatar author={m.author} bot={headerBot} completed={!acceptance && task?.state === 'done' && task.botId === headerBot?.id} size={avatarSize} />
          {direct && !attributed && headerBot && !acceptance && <span aria-hidden data-status-dot={headerBot.status} className="iris-status-dot" />}
        </span>
        {(acceptance === 'passed' || acceptance === 'failed') && (
          <span role="img" aria-label={acceptance === 'passed' ? '验收通过' : '验收未通过'} className={cn('pointer-events-none absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full text-(length:--ui-text-compact-meta) leading-none font-bold ring-2 ring-background',
            acceptance === 'passed' ? 'bg-success text-success-foreground' : 'bg-warning text-warning-foreground')}>
            {acceptance === 'passed' ? <Check className="size-2.5" strokeWidth={3} /> : '!'}
          </span>
        )}
      </div>}</div>
      <div className={cn(group ? 'chat-bot-content flex-1 min-w-0' : 'min-w-0 flex-1', quoteSurface && 'quote-bot-lane', width)}>
        {head && !decisionResult && (
          <div data-slot="message-head" className={cn("mb-1 flex flex-wrap items-center gap-x-2 gap-y-1", (group || direct) && 'mb-(--ui-space-6) gap-x-(--ui-space-8)', group && 'flex-nowrap [&>*:not([data-head-task])]:shrink-0', framed && "mb-1.5 gap-x-1.5")}>
            <span className={cn('font-semibold [overflow-wrap:anywhere]', group || direct ? 'text-(length:--ui-text-chat) leading-[22px] font-bold text-(--ui-ink-1)' : 'text-sm')}>{group ? (headerBot?.name ?? name).replace(/ Bot$/, '') : headerBot?.name ?? name}</span>
            {group ? <>
              {/* Cadora Channels 「发言人和父任务」: name, role tag, · task, time — the same head for every group message. */}
              {headerBot ? <span data-role-tag={headerBot.role} className="iris-role-tag">{headerBot.role === 'pm' ? '需求统筹' : t(`role.${headerBot.role}`)}</span>
                : m.author === 'pm' && <span data-role-tag="pm" className="iris-role-tag">需求统筹</span>}
              {task && <span data-head-task="" className="max-w-[12em] min-w-0 truncate text-(length:--ui-text-3) leading-[18px] text-(--iris-muted)" title={task.title}>·&nbsp;&nbsp;{task.title}</span>}
            </> : pmRow ? null : acceptance ? <span className="text-xs text-muted-foreground">验收智能体 ·</span> : pmHead && !mergeConfirmation ? <span data-role-tag="pm" className="iris-role-tag">需求统筹</span> : mergeConfirmation || pmHead ? <span className="text-xs text-muted-foreground">· 需求统筹{(!compact || framed || mergeConfirmation) && ' ·'}</span> : !compact && (dispatch ? (
              <span data-role-tag="pm" className="iris-role-tag">需求统筹</span>
            ) : !group && bot && <Pill className="h-5" tone={bot.role === 'verify' ? 'success' : bot.role === 'dev' ? 'info' : 'primary'}>{t(`role.${bot.role}`)}</Pill>)}
            {reportRole && !group && <span data-role-tag={m.kind === 'investigation' ? 'verify' : 'pm'} className="iris-role-tag">{reportRole}</span>}
            {!quota && (group || attributed || !compact || framed || !!acceptance || !!development || groupText || mergeConfirmation || reportRole) && (group ? <ClockTime at={m.at} /> : <TimeAgo at={m.at} />)}
          </div>
        )}
        {quote}
        {renderSurface(<>
        {compact && !framed && m.kind === 'decision' && m.resolved && !m.chosen ?
          <p className="py-2 text-sm text-muted-foreground">已处理 · {m.question}（未记录选项）</p>
          : compact && group && m.kind === 'decision' && m.resolved && m.chosen ?
          <div className="text-(length:--ui-text-chat)">
            <BotBubble><Markdown text={m.question} trail={m.taskId && !m.question.includes(m.taskId) && <TaskChip id={m.taskId} task={task} onClick={onTaskClick}/>} /></BotBubble>
            <MetaLine icon={<Check className="size-3.5 shrink-0 text-success-ink"/>} text={`${t('chat.chosen')}：${m.options.find(o => o.id === m.chosen)?.label || m.chosen}`} at={m.at} />
          </div> : <>
        {quota ? <QuotaCard quota={quota} detail={m.kind === 'text' ? m.detail : undefined} at={m.at} bot={lookup(quota.botId)} tasks={taskById} onTaskClick={onTaskClick} />
          : m.kind === 'text' && <TextBubble compact={compact} m={m} task={task} taskById={taskById} lookup={lookup} onTaskClick={onTaskClick} highlighted={!!(m.author === 'pm' && m.decisionId && m.draftState && highlightedDecision === m.decisionId)} />}
        {(m.kind === 'dispatch_batch' || m.kind === 'dispatch') && (
          <DispatchCard group={group} items={m.kind === 'dispatch' ? [m] : m.items} taskById={taskById} lookup={lookup} onTaskClick={onTaskClick} />
        )}
        {m.kind === 'result' && (isPlanCard ? (
          <PlanCard key={`${m.taskId}:${planVersion}`} m={m} task={task} version={planVersion} onTaskClick={onTaskClick} />
        ) : group && m.phase === 'progress' && task?.state === 'designing' && (m.designVersion != null || bot?.role === 'design') ? (
          <DesignProgress at={m.at}
            eyebrow={<><TaskRef id={task.id} title={task.title} onClick={onTaskClick} /> · {bot?.name ?? '设计'} · {m.designVersion == null ? '版本未知' : `第 ${m.designVersion} 版`}</>}
            title={`正在设计${task.title}`}
            description={[m.headline?.replace(/[。.]$/, ''), m.designRuntime || `${bot?.engine || '未知'} @ ${bot?.spaceId || '未知'}`].filter(Boolean).join(' · ')}
            onProgress={onTaskClick ? () => onTaskClick(task.id) : undefined} />
        ) : decisionResult ? <StructuredAcceptanceCard m={m} result={decisionResult} task={task} lookup={lookup} onTaskClick={onTaskClick}
          decisionAuthor={{ name: headerBot?.name ?? name, avatar: <AuthorAvatar author={m.author} bot={headerBot} size={24} /> }} />
          : <ResultCard detailed={group || (compact && direct)} m={m} task={task} lookup={lookup} onTaskClick={onTaskClick} />)}
        {m.kind === 'decision' && <DecisionCard m={m} onTaskClick={onTaskClick} highlighted={highlightedDecision === m.decisionId} />}
        {m.kind === 'prototype' && <PrototypeCard recipient={lookup(m.handoffBotId ?? task?.botId ?? '')} m={m} labels={task?.labels} onTaskClick={onTaskClick} supersededBy={newerDesign && newerDesign > m.version ? newerDesign : undefined} />}
        {m.kind === 'investigation' && <InvestigationCard m={m} taskById={taskById} onTaskClick={onTaskClick} onReply={onQuote} />}
        </>}
        </>, !hasCard)}
      </div>
    </div>
  )
}

type RetryFn = (conversationId: string, localId: string, opts?: { textOnly?: boolean }) => void

function focusComposer() {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[data-testid=composer-frame] textarea')?.focus())
}

/**
 * The model cannot read images (design t-13): text and thumbnails stay in the failed bubble (U-70); the alert says
 * why and that the text is kept; actions right-aligned light → heavy (A-01).
 */
/** Failed sends already shown as the 发送失败 dialog, so a re-render or remount does not ask again. */
const noVisionAsked = new Set<string>()

function NoVisionActions({ m, onRetry }: { m: TextMessage; onRetry?: RetryFn }) {
  const { t } = useTranslation()
  const images = m.images ?? []
  // Cadora Iris 发送失败 (B 22): a send the engine refused for its images asks right away; the inline actions stay.
  const [asking, setAsking] = useState(() => !noVisionAsked.has(m.id) && Date.now() - m.at < 60_000)
  useEffect(() => { noVisionAsked.add(m.id) }, [m.id])
  const backToEdit = () => {
    if (restoredImageCount(m.conversationId, images) > MAX_IMAGES) {
      useAttachments.getState().setNotice(m.conversationId, {
        title: t('chat.restoreOverflowTitle'),
        detail: t('chat.restoreOverflowDetail'),
      })
      focusComposer()
      return
    }
    const ui = useUi.getState()
    const cur = (ui.drafts[m.conversationId] ?? '').trim()
    const nextText = !cur ? m.text : cur === m.text.trim() ? cur : m.text.trim() ? `${m.text}\n${cur}` : cur
    ui.setDraft(m.conversationId, nextText)
    restoreImages(m.conversationId, images)
    useOutbox.getState().remove(m.conversationId, m.id)
    focusComposer()
  }
  const textOnly = () => {
    const { skipped } = restoreImages(m.conversationId, images)
    useAttachments.getState().setNotice(m.conversationId, {
      title: t('chat.imagesKeptTitle'),
      detail: skipped > 0 ? t('chat.imagesKeptPartialDetail') : t('chat.imagesKeptDetail'),
    })
    onRetry?.(m.conversationId, m.id, { textOnly: true })
  }
  return (
    <div className="flex max-w-[86%] flex-col items-end gap-1.5 sm:max-w-[80%] lg:max-w-xl">
      <ModalDialog open={asking} onOpenChange={setAsking} role="alertdialog" size="sm" showCloseButton={false} title="发送失败"
        description={`当前引擎不支持图片，文字和 ${images.length} 张附件已保留。`}
        footer={<>
          <Action variant={m.text.trim() ? 'secondary' : 'primary'} onClick={() => { setAsking(false); backToEdit() }}>{t('chat.backToEdit')}</Action>
          {m.text.trim() && <Action variant="primary" onClick={() => { setAsking(false); textOnly() }}>{t('chat.sendTextOnly')}</Action>}
        </>}>
        <ul aria-label="已保留的附件" className="flex flex-wrap gap-(--ui-space-12)" data-testid="no-vision-images">
          {images.map(image => (
            <li key={image.id}>
              <img src={api.imageUrl(image.id)} alt={image.name} className="aspect-[4/3] w-(--ui-space-96) rounded-(--ui-radius-control) border border-(--ui-border-card) object-cover" />
            </li>
          ))}
        </ul>
      </ModalDialog>
      <p role="alert" className="flex items-start gap-1 text-end text-xs text-destructive">
        <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>{m.localError || t('chat.noVision')}</span>
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link to="/settings" />}>
          {t('chat.openModelSettings')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={backToEdit}>
          {t('chat.backToEdit')}
        </Button>
        {m.text.trim() && (
          <Button type="button" variant="secondary" size="sm" onClick={textOnly}>
            {t('chat.sendTextOnly')}
          </Button>
        )}
        <Button type="button" variant="primary" size="sm" onClick={() => onRetry?.(m.conversationId, m.id)}>
          <RotateCw data-icon="inline-start" className="size-3.5" aria-hidden />
          {t('chat.retrySendFull')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Mobile group chat (T-208): whatever a message carries beyond its one sentence stays on a single gray line under it;
 * long text is cut off here and stays readable in full on the task page and in the tooltip.
 */
function MetaLine({ text, at, icon }: { text?: string; at: number; icon?: ReactNode }) {
  const line = text?.replace(/\s*\n\s*/g, ' · ').trim()
  return (
    <div title={line && line.length > 36 ? text : undefined} className="mt-1 flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
      {icon}
      {line && <><span className="min-w-0 truncate"><InlineMarkdown text={line} /></span>·</>}
      <TimeAgo at={at} className="shrink-0" />
    </div>
  )
}

/** Group chat heads show the clock time (G01 "10:26"); the relative time stays in the tooltip. */
function ClockTime({ at }: { at: number }) {
  const d = new Date(at)
  if (!Number.isFinite(d.getTime())) return null
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const label = day === today ? hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
  return <time dateTime={d.toISOString()} title={d.toLocaleString('zh-CN', { hour12: false })} className="whitespace-nowrap text-(length:--ui-text-3) leading-[17px] text-(--ui-ink-3) tabular-nums">{label}</time>
}

// Cadora Iris: bot speech is a white bubble with a hairline frame, sized to its text.
function BotBubble({ children }: { children: ReactNode }) {
  return <div data-bot-bubble="" className="w-fit max-w-full px-(--ui-space-14) py-(--ui-space-12) text-(length:--ui-text-chat) leading-[21px] [overflow-wrap:anywhere]">{children}</div>
}

function MessageBody({ message, children, compact }: { message: TextMessage; children: ReactNode; compact?: boolean }) {
  if (message.conversationId?.startsWith('group:')) {
    const detail = message.detail?.trim()
    const body = <>
      {children}
      {detail && <div className="mt-1 text-sm opacity-80"><Markdown text={detail} /></div>}
    </>
    if (compact && message.author !== 'user') return <BotBubble>{body}</BotBubble>
    return body
  }
  const detail = message.detail && (
    <div className={cn('min-w-0', (message.text.trim() || message.to || message.taskId) && 'mt-2')}>
      <Markdown text={message.detail} tone={message.author === 'user' && message.localStatus !== 'failed' ? 'primary' : 'card'} />
    </div>
  )
  if (compact && message.author === 'user') return <>{children}{detail}</>
  if (compact) return (
    <>
      <BotBubble>
        {children}
        {detail}
      </BotBubble>
      <MetaLine at={message.at} />
    </>
  )
  return <>{children}{detail}</>
}

type MessageLinks = { lookup: (id: string) => Bot | undefined; onTaskClick?: (id: string) => void }

const draftHighlightBase = 'scroll-my-20 transition-[box-shadow,border-color,background-color] duration-300 motion-reduce:transition-none'
const draftHighlightActive = 'border-primary-border/70 bg-primary/[0.08] ring-2 ring-primary/60'

function DraftRef({ id, own, onClick }: { id: string; own?: boolean; onClick?: (id: string) => void }) {
  return (
    <button
      type="button"
      data-draft-link={id}
      data-inline-ref
      title={`定位到草案 ${id}`}
      onClick={() => onClick?.(id)}
      className={cn(
        'relative inline-flex shrink-0 cursor-pointer items-center rounded-md px-1.5 py-0.5 align-baseline font-mono text-[0.875em] leading-tight font-medium underline underline-offset-2 outline-none transition-colors',
        'after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2',
        own
          ? 'bg-primary-foreground/15 text-primary-foreground decoration-primary-foreground/70 hover:bg-primary-foreground/25 hover:decoration-primary-foreground active:bg-primary-foreground/30 focus-visible:ring-2 focus-visible:ring-primary-foreground/80'
          : 'bg-muted text-primary-ink decoration-primary/60 hover:bg-accent hover:decoration-primary focus-visible:ring-2 focus-visible:ring-ring/50',
      )}
    >
      {id}
    </button>
  )
}

function TextBubble({ m, task, lookup, onTaskClick, compact, highlighted }: MessageLinks & { compact: boolean; m: TextMessage; task?: Task; taskById: Map<string, Task>; highlighted?: boolean }) {
  const setDraft = useUi(s => s.setDraft)
  const pid = m.conversationId.split(':')[1]
  if (m.retry && m.taskId) {
    const controls = <div className="flex flex-wrap items-center gap-1.5">
      <TraceButton taskId={m.taskId} output={m.retry.output} inline />
      <Button variant="secondary" size="sm" onClick={() => {
        const draft = useUi.getState().drafts[m.conversationId] ?? ''
        setDraft(m.conversationId, draft || `请调整 ${m.taskId} 的修复方案，`)
        focusComposer()
      }}><Wrench />调整 Prompt</Button>
      <Button variant="ghost" size="sm" nativeButton={false} render={<Link to="/p/$pid/settings" params={{ pid }} />}><Settings />环境配置</Button>
    </div>
    if (compact && m.conversationId.startsWith('group:')) return <div className="text-(length:--ui-text-chat)">
      <BotBubble><Markdown text={m.text} trail={!m.text.includes(m.taskId) && <TaskChip id={m.taskId} task={task} onClick={onTaskClick}/>} /></BotBubble>
      <MetaLine text={`第 ${m.retry.attempt} 次重试 · ${m.retry.failure}`} at={m.at} />
    </div>
    if (compact) return <div className="text-(length:--ui-text-chat)">
      <BotBubble><Markdown text={m.text} trail={!m.text.includes(m.taskId) && <TaskChip id={m.taskId} task={task} onClick={onTaskClick}/>} /></BotBubble>
      <details className="text-xs text-muted-foreground">
        <summary className="truncate leading-10">第 {m.retry.attempt} 次重试 · {m.retry.failure} · <TimeAgo at={m.at}/></summary>
        <pre className="mb-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.retry.output}</pre>
        {controls}
      </details>
    </div>
    return (
      <ChatCard>
        <ChatCardText>
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <ChatCardTitle>正在处理 {m.taskId} 第 {m.retry.attempt} 次重试修复 (Retry #{m.retry.attempt}/{m.retry.total})</ChatCardTitle>
            <Pill tone="warning" className="h-auto max-w-full py-0.5">{m.retry.failure}</Pill>
          </div>
          <pre className="rounded-lg bg-background p-2 font-mono text-xs leading-[1.35] sm:text-(length:--ui-text-detail) whitespace-pre-wrap [overflow-wrap:anywhere]"><code>{m.retry.output}</code></pre>
          <ChatCardBody>{m.text}</ChatCardBody>
          {controls}
        </ChatCardText>
      </ChatCard>
    )
  }
  const images = m.images ?? []
  const waitingForText = m.conversationId.startsWith('pm:') && m.streaming && m.text.trim() === ''
  const hasText = m.text.trim() !== '' || !!m.detail || !!m.to || !!m.taskId || !!m.streaming
  // The task id already shows as a chip when the text names it; only add the trailing link when it does not.
  const trailRef = m.taskId && !new RegExp(`\\b${m.taskId}\\b`).test(m.text) && <TaskChip id={m.taskId} task={task} bot={task && stageBotId(task) ? lookup(stageBotId(task)!) : undefined} onClick={onTaskClick} />
  const draftCardId = m.author === 'pm' && m.decisionId && m.draftState ? m.decisionId : undefined
  return (
    <ChatCard
      bubble
      data-decision-card={draftCardId}
      data-draft-highlighted={highlighted || undefined}
      className={cn(
        compact ? 'rounded-none border-0 bg-transparent text-(length:--ui-text-2) overflow-visible' : 'rounded-(--ui-radius-card) border border-(--ui-border-card) bg-card text-(length:--ui-text-2)',
        !compact && m.conversationId.startsWith('pm:') && 'rounded-(--ui-radius-bubble) text-(length:--ui-text-chat) leading-[22px]',
        !compact && m.conversationId.startsWith('group:') && 'text-(length:--ui-text-chat) leading-[21px]',
        m.conversationId.startsWith('group:') && '[&_ul]:pl-2 [&_ul>li>span:first-child]:text-center [&_ul>li>span:first-child]:text-foreground',
        draftCardId && draftHighlightBase,
        highlighted && cn('rounded-2xl', draftHighlightActive),
      )}
      busy={m.streaming}
      data-bot-bubble={!compact && m.conversationId.startsWith('group:') ? '' : undefined}
    >
      {images.length > 0 && <BubbleImages images={images} tone="card" />}
      {waitingForText && (
        <p className="hidden min-h-(--ui-control-h) min-w-32 items-center px-(--ui-space-16) text-muted-foreground lg:flex">
          等待回复…
        </p>
      )}
      {hasText && (
        <div className={cn(!compact && (m.conversationId.startsWith('group:') ? ['px-(--ui-space-14)', images.length > 0 ? 'pt-0.5 pb-(--ui-space-12)' : 'py-(--ui-space-12)'] : m.conversationId.startsWith('pm:') ? ['px-(--ui-space-16)', images.length > 0 ? 'pt-0.5 pb-(--ui-space-14)' : 'py-(--ui-space-14)'] : ['px-3.5', images.length > 0 ? 'pt-0.5 pb-2' : 'py-2']), waitingForText && 'lg:hidden')} data-streaming={m.streaming || undefined}>
          <MessageBody message={m} compact={compact}>
            <Markdown
              text={m.text}
              streaming={m.streaming}
              lead={m.to && <Mention bubble={m.conversationId.startsWith('group:')} bot={m.to === 'user' ? undefined : lookup(m.to)} you={m.to === 'user'} />}
              trail={(trailRef || m.streaming) && <>{trailRef}{m.streaming && <StreamCaret />}</>}
            />
          </MessageBody>
        </div>
      )}
      {m.replyNotice && (
        <p role="status" className={cn('py-1 text-sm text-warning-ink [overflow-wrap:anywhere]', !compact && 'px-3.5 pb-2')}>
          {m.replyNotice}
          {m.retryOf && <RetryReply key={m.id} message={m} />}
        </p>
      )}
    </ChatCard>
  )
}

function RetryReply({ message }: { message: TextMessage }) {
  const client = useQueryClient()
  const retry = useMutation({
    mutationFn: () => api.retryReply(message.conversationId, message.id),
    onSettled: () => client.invalidateQueries({ queryKey: ['messages', message.conversationId] }),
    onError: (error) => toast.error(error.message || '重试请求未能发出，请再试一次'),
  })
  const pending = retry.isPending || retry.isSuccess
  return (
    <Action variant="secondary" size="compact" busy={pending} onClick={() => retry.mutate()}>
      <RotateCw className={cn(retry.isPending && 'motion-safe:animate-spin')} aria-hidden />重试回复
    </Action>
  )
}

// ---------- cards (frontend-spec §4.3) ----------

function Assignment({ item, lookup }: Pick<MessageLinks, 'lookup'> & { item: DispatchItem }) {
  const mention = (id: string) => {
    const bot = lookup(id)
    return bot ? <Mention bot={bot} /> : <span>{id || '未指派'}</span>
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-(length:--ui-text-detail) text-muted-foreground [overflow-wrap:anywhere]">
      {item.reassignedTo ? <>
        {item.to && <span className="min-w-0 leading-11">原先派给 {mention(item.to)}</span>}
        <span className="min-w-0 leading-11">{item.to ? '现改派至' : '现指派给'} {mention(item.reassignedTo)}</span>
      </> : <span className="min-w-0 leading-11">{item.to ? <>已派给 {mention(item.to)}</> : '未指派'}</span>}
    </div>
  )
}

type DispatchRow = { item: DispatchItem; task?: Task; label: string; dot: ReactNode }

/**
 * Cadora Iris 单项派工 (01 派工与排队): task and state, title, one line, and who has it.
 * Queued, reassigned, blocked and finished tasks each read as their own state.
 */
function SingleDispatch({ row: { item, task }, taskById, lookup, onTaskClick, status }: MessageLinks & {
  row: DispatchRow
  taskById: Map<string, Task>
  status: (task?: Task) => string
}) {
  const to = item.reassignedTo || item.to
  const bot = lookup(to)
  const botName = bot?.name ?? to
  const ref = <TaskRef id={item.taskId} title={item.title} onClick={onTaskClick} />
  const blockers = task?.deps.map(id => ({ id, task: taskById.get(id) })).filter(dep => dep.task?.state !== 'done') ?? []
  const blocked = !!item.failure || task?.queueWait === 'dependency_error' || (task?.queueWait === 'dependency' && blockers.length > 0)
  const queued = !blocked && task?.state === 'ready' && !!task.waiting && task.waiting !== '马上开始'
  const done = task?.state === 'done'
  if (groupRecords && !item.failure && task?.queueWait === 'dependency' && blockers.length && blockers.every(d => d.task && !['canceled', 'parked', 'paused'].includes(d.task.state)))
    return <div className="chat-wait" data-dispatch="auto-wait">{ref} 等待 {blockers.map(d => d.id).join('、')} 完成。{task.waiting}</div>
  if (blocked) return (
    <ChatCard data-dispatch="blocked">
      <ChatCardEyebrow icon={TriangleAlert} tone="warning">{ref} · 需处理</ChatCardEyebrow>
      <ChatCardTitle>{item.title}暂时无法开始</ChatCardTitle>
      <ChatCardBody>{item.failure || task?.waiting || '要先完成前置任务。'}</ChatCardBody>
      {blockers.length > 0 && (
        <ChatCardInset>
          <ul className="grid gap-(--ui-space-8)">
            {blockers.map(dep => (
              <li key={dep.id} className="flex min-w-0 items-center gap-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-2) before:size-(--ui-space-4) before:shrink-0 before:rounded-full before:bg-current">
                <button type="button" onClick={() => onTaskClick?.(dep.id)} className="min-w-0 truncate text-start hover:text-(--ui-ink-1)">{dep.task?.title ?? dep.id} · {status(dep.task)}</button>
              </li>
            ))}
          </ul>
        </ChatCardInset>
      )}
    </ChatCard>
  )
  // Cadora Channels G03: PM says it in one line to the member, the handoff row carries the task and who has it.
  const kind = queued ? 'queued' : done ? 'done' : item.reassignedTo ? 'reassigned' : 'single'
  const line = queued ? task?.waiting || `${shortBotName(botName)} 正在处理其他任务，空出后会自动开始。`
    : done ? `${shortBotName(botName)} 已交付。`
      : item.reassignedTo ? item.note || `改由${shortBotName(botName)}接手${bot?.role === 'design' ? '设计' : bot?.role === 'verify' ? '验收' : '开发'}，原分支和评审记录已保留。`
        : item.note || `${item.title}交给你了，完成后交给验收。`
  const handoffStatus = queued ? (task?.queueRank ? `排队第 ${task.queueRank}` : '排队中')
    : done ? '已完成' : item.reassignedTo ? '已移交' : item.rework ? '返工' : undefined
  return (
    <div data-dispatch={kind} className="grid min-w-0 justify-items-start gap-(--ui-space-8)">
      {!(groupRecords && done) && <WorkText>{bot && !done && <><Mention bot={bot} bubble />{' '}</>}{line}</WorkText>}
      <HandoffBar to={bot} toLabel={bot ? undefined : to || '未指派'} status={handoffStatus}>
        <TaskChip id={item.taskId} task={task} onClick={onTaskClick} />
        <span className="min-w-0 truncate">{item.title}</span>
      </HandoffBar>
    </div>
  )
}

function DispatchCard({ items, taskById, lookup, onTaskClick }: MessageLinks & { group: boolean; items: DispatchItem[]; taskById: Map<string, Task> }) {
  const [details, setDetails] = useState(false)
  const panelId = useId()
  const { t } = useTranslation()
  const status = (task?: Task) => {
    const state = task && displayState(task)
    return state ? groupTaskLabel(state, t(`taskState.${state}`)) : '状态未知'
  }
  const rows = items.map(item => {
    const task = taskById.get(item.taskId)
    const label = status(task)
    const tone = task && taskStateMeta[displayState(task)]?.tone
    const dot = <span aria-hidden className={cn('size-2 shrink-0 rounded-full',
      tone === 'success' ? 'bg-success' : tone === 'warning' || task?.state === 'paused' ? 'bg-warning'
        : tone === 'info' || task?.state === 'ready' ? 'bg-info' : 'bg-muted-foreground')} />
    return { item, task, label, dot }
  })
  const total = items.every(item => item.estimatedMinutes != null && item.estimatedMinutes > 0)
    ? items.reduce((sum, item) => sum + (item.estimatedMinutes ?? 0), 0)
    : undefined
  const count = items.length
  if (count === 1) return <SingleDispatch row={rows[0]} taskById={taskById} lookup={lookup} onTaskClick={onTaskClick} status={status} />
  if (!count) return <div className="chat-wait">暂无可显示的派工记录</div>
  const allDone = rows.every(({ task }) => task?.state === 'done')
  const blocked = rows.filter(({ item, task }) => item.failure || task?.queueWait === 'dependency_error')
  if (allDone) return (
    <ChatCard data-dispatch="done">
      <ChatCardEyebrow icon={Check} tone="success">项目组 · 已完成</ChatCardEyebrow>
      <ChatCardTitle>{count === 2 ? '两' : count === 3 ? '三' : count} 项派工已全部完成</ChatCardTitle>
      <ChatCardBody>{rows.map(({ item }) => item.title).join('、')}</ChatCardBody>
    </ChatCard>
  )
  return (
    <div>
      <ChatCard data-dispatch="batch">
        {compactCards ? (
          <div className="lc-caption">
            <MessageSquare size={16} aria-hidden />
            <b>{blocked.length ? '派工' : '已安排'} {count} 项任务</b>
            {blocked.length > 0 && <span className="lc-warning">{blocked.length} 项受阻</span>}
          </div>
        ) : <>
          <ChatCardEyebrow icon={blocked.length ? TriangleAlert : MessageSquare} tone={blocked.length ? 'warning' : 'neutral'}>项目组 · {count} 项{blocked.length ? ` · ${blocked.length} 项需处理` : ''}</ChatCardEyebrow>
          <ChatCardTitle>{count === 2 ? '两项任务已入队' : `${count} 项任务已入队`}</ChatCardTitle>
          <ChatCardBody>全部已入队，按依赖顺序自动调度</ChatCardBody>
        </>}
        <ChatCardInset>
          <ul id={panelId} className="grid gap-(--ui-space-8)">
            {rows.map(({ item, task, label }) => {
              const to = item.reassignedTo || item.to
              const bot = lookup(to)
              if (compactCards) return <li key={item.taskId}>
                <button type="button" className="lc-assignment" onClick={() => onTaskClick?.(item.taskId)}
                  title={item.taskId + ' · ' + item.title + ' · ' + label}>
                  <span className="lc-task">{item.title}</span>
                  <span className="lc-owner">
                    {bot && <MemberAvatar bot={bot} size={21} />}
                    <span>{bot?.name.replace(/ Bot$/, '') || to || '未指派'}</span>
                  </span>
                  <ChevronRight size={14} aria-hidden />
                </button>
                {(item.failure || task?.queueWait === 'dependency_error') &&
                  <p className="lc-warning">{item.failure || task?.waiting || '依赖受阻'}</p>}
              </li>
              return (
                <li key={item.taskId} className="flex min-w-0 items-center gap-(--ui-space-8) text-(length:--ui-text-detail) text-(--ui-ink-2) before:size-(--ui-space-4) before:shrink-0 before:rounded-full before:bg-current">
                  <button type="button" onClick={() => onTaskClick?.(item.taskId)} title={`${item.taskId} · ${label}`} className="min-w-0 truncate text-start hover:text-(--ui-ink-1)">
                    {item.title} · {bot?.name?.replace(/ Bot$/, '') ?? to}
                    <span className="sr-only"> · {item.taskId} · {label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </ChatCardInset>
        <div className="flex flex-wrap items-center justify-between gap-x-(--ui-space-8) text-(length:--ui-text-3) text-(--iris-muted)">
          <button type="button" aria-expanded={details} onClick={() => setDetails(v => !v)} className="inline-flex items-center gap-(--ui-space-4) hover:text-(--ui-ink-1)">
            {compactCards ? (details ? '收起详情' : '分工与依赖') : details ? '收起派工及依赖链' : '查看全部派工及依赖链'}
            <ChevronRight className={cn('size-(--ui-icon-sm)', details && 'rotate-90')} aria-hidden />
          </button>
          {compactCards ? (total && <span>预计 {total.toLocaleString()} 分钟</span>) : <span>预计总耗时 {total ? `~${total}m` : '未知'}</span>}
        </div>
        {details && (
          <section aria-label="派工及依赖链" className="iris-dispatch-details">
            {rows.map(({ item, task, label, dot }) => {
              const checklist = item.checklist?.length ? item.checklist : task?.criteria.map(c => c.text)
              return (
                <article key={item.taskId} className="iris-dispatch-detail">
                  <header className="flex min-w-0 items-center gap-(--ui-space-8)">
                    <TaskRef id={item.taskId} title={label} onClick={onTaskClick} />
                    <b className="min-w-0 flex-1 truncate font-semibold text-(--ui-ink-1)">{item.title}</b>
                    <span className="inline-flex shrink-0 items-center gap-(--ui-space-4) text-(--iris-muted)">{dot}{label}</span>
                  </header>
                  <dl className="iris-dispatch-facts">
                    <div><dt>负责</dt><dd><Assignment item={item} lookup={lookup} /></dd></div>
                    <div><dt>前置</dt><dd>{task ? task.deps.length ? task.deps.map(id => (
                      <TaskRef key={id} id={id} title={status(taskById.get(id))} onClick={onTaskClick} />
                    )) : '无' : '未知'}</dd></div>
                    {item.note && <div><dt>说明</dt><dd>{item.note}</dd></div>}
                  </dl>
                  {!!checklist?.length && <details>
                    <summary className="cursor-pointer leading-11 text-(--iris-muted)">验收标准 {checklist.length} 条</summary>
                    <ol className="ms-5 list-decimal space-y-1">{checklist.map((text, i) => <li key={i}>{text}</li>)}</ol>
                  </details>}
                </article>
              )
            })}
          </section>
        )}
      </ChatCard>
    </div>
  )
}

function ResultCard({ detailed, m, task, lookup, onTaskClick }: { detailed: boolean; m: ResultCardMessage; task?: Task; lookup?: (id: string) => Bot | undefined; onTaskClick?: (id: string) => void }) {
  if (m.development) return <DevelopmentCard m={m} data={m.development} onTaskClick={onTaskClick} />
  if (isMergeConfirmation(m)) return <MergeConfirmationCard m={m} task={task} onTaskClick={onTaskClick} />
  // T-328: a verification card with a structured result lists its checks; anything missing or malformed
  // falls through to the cards below (the one-line headline), as before.
  const structured = !m.actions?.length ? readAcceptance(m.acceptanceResult) : undefined
  if (structured?.state === 'running') return <AcceptanceProgress key={structured.runId} m={m} result={structured} task={task} onTaskClick={onTaskClick} />
  if (m.phase === 'result' && structured?.items?.length && (structured.state === 'passed' || structured.state === 'failed')) {
    return <StructuredAcceptanceCard m={m} task={task} result={structured} lookup={lookup} onTaskClick={onTaskClick} />
  }
  if (detailed && m.phase === 'result' && !m.actions?.length) {
    const legacy = m.headline.match(/^已提交 (\d+) 个文件$/)
    if (m.outcome !== 'fail' && (m.commit || legacy)) {
      const sha = m.detail?.match(/ · ([a-f0-9]{7,40}) · \d+ 分钟$/)?.[1]
      const commit = m.commit ?? { count: Number(legacy?.[1]), branch: task?.branch, sha }
      return <CommitCard m={m} verifier={commit.verifierId ? lookup?.(commit.verifierId) : undefined} author={lookup?.(m.author)} task={task} commit={commit} onTaskClick={onTaskClick} />
    }
    const report = m.acceptance
    if (m.outcome === 'pass' && report?.criteria.length && report.criteria.every(c =>
      c.status === 'pass' && report.checks.some(check => check.status === 'pass' && check.criteria?.includes(c.id))
    )) {
      return <StructuredAcceptanceCard m={m} task={task} onTaskClick={onTaskClick} result={{
        state: 'passed', runId: report.runId,
        items: report.criteria.map((c, i) => ({ no: i + 1, id: c.id, description: c.text, passed: true, reason: '' })),
      }} />
    }
  }
  return <GeneralResult m={m} planTitle={task?.kind === 'plan' && m.conversationId.startsWith('group:') ? task.title : undefined} onTaskClick={onTaskClick} />
}

function GeneralResult({ m, planTitle, onTaskClick }: { m: ResultCardMessage; planTitle?: string; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const [done, setDone] = useState<string | null>(null)
  const run = (id: string) => {
    act.mutate(
      { taskId: m.taskId, action: id },
      {
        onError: error => { if (id === 'approve') toast.error(error.message) },
        onSuccess: () => {
          setDone(id)
          if (id === 'merge') toast.success(t('toast.merged', { task: m.taskId }))
          else toast(t('toast.done'))
        },
      },
    )
  }
  const actions = m.actions ?? []
  const danger = actions.find(action => action.id === 'cancel')
  const primary = actions.find(action => action.primary && action !== danger)
  // Cadora Iris: two buttons at most (primary + one), the rest under 更多; cancel goes last.
  const cardActions: CardAction[] = [...(primary ? [primary] : []), ...actions.filter(action => action !== primary && action !== danger), ...(danger ? [danger] : [])]
    .map(action => ({
      key: action.id,
      label: action.label,
      tone: action === primary ? 'primary' as const : action === danger ? 'danger' as const : undefined,
      busy: act.isPending && act.variables.action === action.id,
      disabled: act.isPending && act.variables.action !== action.id,
      onClick: () => run(action.id),
    }))
  const evidence = m.evidence ?? []
  const headline = formatChatStatusText(m.headline)
  if (done) {
    const label = actions.find(action => action.id === done)?.label
    return (
      <ChatCard data-result="handled">
        <div role="status" className="contents">
          <ChatCardEyebrow icon={Check} tone="success"><TaskRef id={m.taskId} title={planTitle} onClick={onTaskClick} /> · {t('chat.handled')}</ChatCardEyebrow>
          <ChatCardTitle>{planTitle || headline}</ChatCardTitle>
          {label && <ChatCardBody>已选「{label}」。</ChatCardBody>}
        </div>
      </ChatCard>
    )
  }
  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText>
        {(() => {
          const unverified = m.outcome === 'pass' && (m.unverified ?? 0) > 0
          const state = m.phase !== 'result' ? (m.phase === 'ack' ? t('chat.phaseAck') : t('chat.phaseProgress'))
            : m.outcome === 'fail' ? t('chat.outcomeFail') : unverified ? t('chat.outcomeUnverified', { count: m.unverified }) : m.outcome === 'pass' ? t('chat.outcomePass') : undefined
          const tone = m.phase !== 'result' ? 'neutral' : m.outcome === 'fail' ? 'danger' : unverified ? 'warning' : m.outcome === 'pass' ? 'primary' : 'neutral'
          const icon = m.phase !== 'result' ? GitBranch : m.outcome === 'fail' || unverified ? TriangleAlert : m.outcome === 'pass' ? ClipboardCheck : GitBranch
          return <ChatCardEyebrow icon={icon} tone={tone}><TaskRef id={m.taskId} title={planTitle} onClick={onTaskClick} />{state && <> · {state}</>}</ChatCardEyebrow>
        })()}
        <ChatCardTitle>{planTitle || headline}</ChatCardTitle>
        {planTitle && <ChatCardBody>{headline}</ChatCardBody>}
        {m.detail && (m.conversationId?.startsWith('group:') ? <ChatCardBody detail={replaceUtcWithBeijing(m.detail)} /> : <ChatCardBody>{replaceUtcWithBeijing(m.detail)}</ChatCardBody>)}
      </ChatCardText>
      {evidence.length > 0 && (
        <ChatCardInset>
          <div className="flex min-w-0 items-start gap-1.5 overflow-x-auto no-scrollbar">
            {evidence.map((e) =>
              e.kind === 'screenshot' ? (
                <button
                  key={e.label}
                  type="button"
                  onClick={() => onTaskClick?.(m.taskId)}
                  aria-label={e.label}
                  className="flex shrink-0 flex-col gap-1 rounded-lg bg-muted p-1.5 text-start outline-none hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent"
                >
                  {e.artifactId ? (
                    <EvidenceImage artifactId={e.artifactId} alt={e.label}
                      className={cn('rounded-sm object-cover', Number(e.viewport) > 600 ? 'h-24 w-40 object-left-top' : 'h-24 w-14 min-h-0 object-top')} />
                  ) : (
                    <ScreenshotThumb variant={m.outcome === 'fail' ? 'fail' : 'impl'} className="h-24 w-14 rounded-sm border-0" />
                  )}
                  <span className="max-w-40 truncate px-0.5 text-(length:--ui-text-3) text-muted-foreground">{e.label}</span>
                </button>
              ) : (
                <button key={e.label} type="button" onClick={() => onTaskClick?.(m.taskId)} className={cn(cardRowClass, 'w-auto shrink-0 text-xs')}>
                  {e.kind === 'checks' ? <FileCheck2 className="size-3.5 shrink-0" aria-hidden /> : <Link2 className="size-3.5 shrink-0" aria-hidden />}
                  <span className="whitespace-nowrap">{e.label}</span>
                </button>
              ),
            )}
          </div>
          <CardActions actions={cardActions} />
        </ChatCardInset>
      )}
      {evidence.length === 0 && <CardActions actions={cardActions} className="border-t pt-(--ui-space-12)" />}
    </ChatCard>
  )
}

function DecisionCard({ m, onTaskClick, highlighted }: { m: DecisionCardMessage; onTaskClick?: (id: string) => void; highlighted?: boolean }) {
  const { t } = useTranslation()
  const decide = useDecide(m.conversationId.split(':')[1], m.taskId)
  const attempted = decide.variables?.optionId
  const stepSkipError = decisionStepSkipError(decide.error)
  const chosen = m.chosen || (decide.isSuccess && !m.draftId ? attempted : undefined)
  const choose = (optionId: string) => {
    if (!chosen && !decide.isPending) decide.mutate({ decisionId: m.decisionId, optionId, label: m.options.find(o => o.id === optionId)?.label })
  }
  const [expanded, setExpanded] = useState(false)
  const [showCriteria, setShowCriteria] = useState(false)
  const choice = m.options.find(o => o.id === chosen)
  // Up to three options without explanations read as card actions (primary = recommended); others stay rows.
  const plainOptions = m.options.length <= 3 && m.options.every(o => !o.detail)
  const direct = m.conversationId?.startsWith('pm:')
  const draft = direct && m.draft
  const criteria = draft ? draft.tasks.flatMap(task => task.criteria) : []
  // Ordinary decisions also return taskIds for the existing task.
  const created = m.createdTasks ?? (direct && (draft || m.draftId) ? m.taskIds?.map((id, i) => ({
    id, assignee: m.botNames?.[i] || '未知',
  })) : undefined) ?? []
  // Draft items that matched open tasks: nothing new was built for them, the card links the originals.
  const existing = direct ? (m.existingTaskIds ?? []).filter(id => !created.some(task => task.id === id)) : []
  if (groupRecords && !draft && !m.draftId && !created.length && !existing.length && (chosen || m.chosenLabel || m.resolved)) {
    const answer = m.chosenLabel || choice?.label || chosen
    return <div className="chat-history" data-decision-card={m.decisionId}>
      {m.taskId && <TaskChip id={m.taskId} onClick={onTaskClick} />} {m.question}
      <div><Check size={14} /> {answer ? `${t('chat.chosen')}：${answer}` : '已处理'}</div>
    </div>
  }
  if (direct && (chosen || m.chosenLabel || m.resolved)) {
    const first = created[0]?.id ?? m.taskId ?? m.taskIds?.[0]
    return (
      <ChatCard
        data-decision-card={m.decisionId}
        data-draft-highlighted={highlighted || undefined}
        className={cn(
          draftHighlightBase,
          highlighted && draftHighlightActive,
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <TaskCardHead plain line="h-6" chip={first && <TaskRefChip dot="bg-success" className="bg-card">
            <TaskRef id={first} onClick={onTaskClick} />
          </TaskRefChip>}>
            <Pill tone="success" icon={Check} className="h-auto max-w-full py-1 whitespace-normal">
              {chosen || m.chosenLabel ? `已选择：${m.chosenLabel || choice?.label || chosen}` : created.length > 0 ? '草案已执行' : '已处理（未记录选项）'}
            </Pill>
          </TaskCardHead>
          {created.length > 0 && (chosen || m.chosenLabel) && <span className="ms-auto">草案已执行</span>}
          {!created.length && existing.length > 0 && <span className="ms-auto">未重复建任务</span>}
          {!chosen && !m.chosenLabel && !created.length && <span>{m.question}</span>}
        </div>
        {created.length > 0 && <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-border/60 py-1">
          <div className="flex min-w-0 items-start gap-2 py-2 leading-5">
            <CornerDownRight className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>已自动创建 {created.map(t => t.id).join('、')} 并派发至{' '}
              {[...new Set(created.map(t => t.assignee))].map((name, i) => (
                <span key={name}>{i > 0 && ' 与 '}<CodeXml aria-hidden className="inline size-3.5 align-text-bottom" /> {name}</span>
              ))}
            </span>
          </div>
          <Action variant="ghost" className="ms-auto" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
            {expanded ? '收起已建任务' : '查看已建任务'} <ChevronRight className={cn('size-4', expanded && 'rotate-90')} />
          </Action>
          {expanded && <div className="w-full divide-y">{created.map(task => (
            <button key={task.id} className={cardRowClass} onClick={() => onTaskClick?.(task.id)}>{task.id} · {task.assignee}</button>
          ))}</div>}
        </div>}
        {existing.length > 0 && <div data-existing-tasks className="flex min-w-0 items-start gap-2 border-t border-border/60 py-3 leading-5">
          <CornerDownRight className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            已有任务（此前已建，本次未重复创建）：
            {existing.map((id, i) => <span key={id}>{i > 0 && '、'}<TaskRef id={id} own onClick={onTaskClick} /></span>)}
          </span>
        </div>}
      </ChatCard>
    )
  }
  const details = (!chosen || expanded) && (
    <>
      {direct ? <ChatCardText>
        {draft
          ? <ChatCardEyebrow icon={BookOpen} tone="primary">PM 草案 · {draft.tasks.length} 项</ChatCardEyebrow>
          : <ChatCardEyebrow icon={CircleHelp} tone="primary">{m.taskId && <><TaskRef id={m.taskId} onClick={onTaskClick} /> · </>}{t('chat.decisionPending')}</ChatCardEyebrow>}
        <ChatCardTitle>{m.question}</ChatCardTitle>
        {created.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          已派工
          {created.map(task => <TaskRef key={task.id} id={task.id} onClick={onTaskClick} />)}
        </div>}
        {(m.situation || m.context) && <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{replaceUtcWithBeijing(m.situation || m.context || '')}</p>}
        {/* Cadora Iris 草案 (16): eyebrow, question and situation first; the summary and tasks under them. */}
        {draft && <>
          <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{draft.summary}</p>
          {draft.journey?.text && <ChatCardInset><JourneyBlock journey={draft.journey} /></ChatCardInset>}
          <ChatCardInset>
            <ol className="divide-y divide-border/60">
              {draft.tasks.map((task, index) => (
                <li key={index} className="flex items-center gap-1.5 py-2 last:pb-0">
                  <span className="self-start text-muted-foreground">{index + 1}.</span>
                  <span className="min-w-0 flex-1">{task.title}</span>
                  <span className="flex max-w-[42%] items-center gap-1 rounded-full border bg-card px-1.5 py-0.5 text-xs font-medium text-muted-foreground"><CodeXml className="size-3.5 shrink-0" />{task.assignee}</span>
                </li>
              ))}
            </ol>
            {criteria.length > 0 && <Action variant="ghost" className="self-start" aria-expanded={showCriteria} onClick={() => setShowCriteria(!showCriteria)}>
              {showCriteria ? '收起' : '展开'}验收标准明细（{criteria.length} 条）<ChevronDown className={cn('size-4', showCriteria && 'rotate-180')} />
            </Action>}
            {criteria.length > 0 && <MotionFold open={showCriteria} gap="var(--ui-space-4)">
              <ol className="list-decimal space-y-1 ps-5 pb-3 text-(length:--ui-text-detail) text-muted-foreground">{criteria.map((line, i) => <li key={i}>{line}</li>)}</ol>
            </MotionFold>}
          </ChatCardInset>
        </>}
      </ChatCardText> : (
      <ChatCardText>
        <ChatCardEyebrow icon={m.resolved ? Check : CircleHelp} tone={m.resolved ? 'success' : 'warning'}>
          {m.taskId && <><TaskRef id={m.taskId} onClick={onTaskClick} /> · </>}{m.resolved ? t('chat.resolved') : chosen ? t('chat.chosen') : t('chat.decisionPending')}
        </ChatCardEyebrow>
        <ChatCardTitle>{m.question}</ChatCardTitle>
        {compactCards && (m.situation || m.context) && <p className="lc-context">{replaceUtcWithBeijing(m.situation || m.context || '')}</p>}
      </ChatCardText>)}
      {compactCards && !chosen && !m.resolved && !plainOptions &&
        <span className="lc-direct">点击选项直接提交</span>}
      {!chosen && !m.resolved && plainOptions && (
        <div className="grid gap-(--ui-space-8)">
          <CardActions actions={[...m.options].sort((x, y) => Number(!!y.recommended) - Number(!!x.recommended)).map(o => ({
            key: o.id, label: o.label, tone: o.recommended ? 'primary' as const : undefined,
            busy: decide.isPending && attempted === o.id, disabled: decide.isPending, onClick: () => choose(o.id),
          }))} />
          {decide.isError && attempted && (
            <div role="alert" className="flex flex-wrap items-center justify-end gap-2 text-(length:--ui-text-detail) text-destructive">
              <AlertCircle className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{stepSkipError ?? t('chat.decisionFailed', { option: m.options.find(o => o.id === attempted)?.label })}</span>
              <Action variant="ghost" onClick={() => choose(attempted)}><RotateCw data-icon="inline-start" aria-hidden />{stepSkipError ? '重新跳过' : t('chat.retrySendFull')}</Action>
            </div>
          )}
        </div>
      )}
      {(!m.resolved || chosen) && !(plainOptions && !chosen) && <ChatCardInset>
        {[...m.options].sort((x, y) => Number(!!y.recommended) - Number(!!x.recommended)).map((o) => {
          const isChosen = chosen === o.id
          return (
            <button
              key={o.id}
              type="button"
              disabled={!!chosen || decide.isPending}
              aria-busy={decide.isPending && attempted === o.id || undefined}
              aria-pressed={chosen ? isChosen : undefined}
              onClick={() => choose(o.id)}
              data-chat-choice={compactCards ? (o.recommended ? "suggested" : "normal") : undefined}
              className={cn(
                cardRowClass,
                'flex-col items-start gap-0.5 py-2.5 enabled:active:opacity-75 disabled:cursor-default',
                direct && 'justify-center bg-muted/65 py-2',
                !chosen && o.recommended && (direct ? 'bg-primary/[0.08] inset-ring inset-ring-primary/20 hover:bg-primary/15' : 'bg-primary/5'),
                chosen && 'hover:text-muted-foreground',
                isChosen && 'bg-primary/10 hover:bg-primary/10',
                chosen && !isChosen && 'bg-transparent hover:bg-transparent',
              )}
            >
              <span className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn('min-w-0 text-(length:--ui-text-chat) font-medium text-foreground [overflow-wrap:anywhere]', direct && 'text-sm font-semibold text-foreground/80', direct && o.recommended && 'text-primary-ink')}>{o.label}</span>
                {o.recommended && <Pill tone="primary" className={direct ? "h-5 bg-primary/10 px-1.5 text-primary-ink" : undefined}>{t('chat.recommended')}</Pill>}
                {decide.isPending && attempted === o.id && !chosen && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {isChosen && (
                  <Pill tone="success" icon={Check}>
                    {t('chat.chosen')}
                  </Pill>
                )}
              </span>
              {o.detail && <span className={cn("leading-relaxed [overflow-wrap:anywhere]", direct && "max-w-full text-xs text-muted-foreground")}>{o.detail}</span>}
              {compactCards && !chosen && <ChevronRight className="lc-next" size={16} aria-hidden />}
            </button>
          )
        })}
        {!chosen && decide.isError && attempted && (
          <div role="alert" className="flex flex-wrap items-center gap-2 px-2 text-(length:--ui-text-detail) text-destructive">
            <AlertCircle className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {stepSkipError ?? t('chat.decisionFailed', { option: m.options.find(o => o.id === attempted)?.label })}
            </span>
            <Action variant="ghost" onClick={() => choose(attempted)}>
              <RotateCw data-icon="inline-start" aria-hidden />
              {stepSkipError ? '重新跳过' : t('chat.retrySendFull')}
            </Action>
          </div>
        )}
      </ChatCardInset>}
    </>
  )
  return (
    <ChatCard
      busy={decide.isPending}
      data-decision-card={m.decisionId}
      data-chat-pending={!chosen && !m.chosenLabel && !m.resolved && m.options.length > 0 || undefined}
      data-draft-highlighted={highlighted || undefined}
      className={cn(draftHighlightBase, highlighted && draftHighlightActive,
       compactCards && !draft && !m.taskId && plainOptions && !m.context && !m.situation && !m.resolved && !chosen && m.options.length > 0 && 'lc-quick')}
    >
      {chosen && (
        <Action variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
          <Check className="size-4 shrink-0 text-success-ink" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t('chat.chosen')}：{m.chosenLabel || choice?.label || chosen}</span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', expanded && 'rotate-180')} aria-hidden />
        </Action>
      )}
      {details}
    </ChatCard>
  )
}

function PrototypeCard({ m, recipient, labels, onTaskClick, supersededBy }: { m: PrototypeCardMessage; recipient?: Bot; labels?: string[]; onTaskClick?: (id: string) => void; supersededBy?: number }) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const navigate = useNavigate()
  const fresh = useFreshReferences()
  const delivery = m.conversationId?.startsWith('group:') && m.state === 'approved'
  if (isCodeDesign(m) || m.conversationId?.startsWith('group:') || supersededBy) {
    return (
      <DesignChatCard
        labels={labels}
        taskId={m.taskId}
        version={m.version}
        state={m.state}
        note={m.note}
        branch={m.branch}
        commitSha={m.commitSha}
        commitUrl={m.commitUrl}
        screenshots={m.screenshots}
        fallbackScreenshot={m.screenshot}
        headerStart={<TaskRef id={m.taskId} onClick={onTaskClick} />}
        delivery={delivery}
        recipient={recipient?.role === 'dev' ? <MentionChip bot={recipient} onOpenChange={fresh} /> : undefined}
        review={m.review}
        onReview={() => onTaskClick?.(m.taskId)}
        supersededBy={supersededBy}
        onOpenPreview={m.site || !isCodeDesign(m) ? () => navigate({ to: '/proto/$protoId', params: { protoId: m.prototypeId }, search: { task: m.taskId } }) : undefined}
      />
    )
  }
  const open = () => navigate({ to: '/proto/$protoId', params: { protoId: m.prototypeId }, search: { task: m.taskId } })
  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText>
        <ChatCardMeta>
          <TaskRef id={m.taskId} onClick={onTaskClick} />
          <Pill tone={m.state === 'approved' ? 'success' : m.state === 'draft' ? 'warning' : 'neutral'} icon={m.state === 'rejected' ? XCircle : m.state === 'skipped' ? ImageIcon : undefined} className="tabular-nums">
            {m.state === 'approved' ? t('chat.approved') : m.state === 'rejected' ? t('design.versionRejected', { v: m.version }) : m.state === 'skipped' ? t('task.design.skipped') : t('chat.version', { v: m.version })}
          </Pill>
          <CardLabels labels={labels} variant="chat" />
        </ChatCardMeta>
        {m.note && <ChatCardBody>{m.note}</ChatCardBody>}
      </ChatCardText>
      <ChatCardInset>
        <button type="button" onClick={open} className={cn(cardRowClass, 'gap-3 p-1.5 pe-3')}>
          {m.screenshot ? (
            <EvidenceImage artifactId={m.screenshot} alt="原型截图" className="h-20 w-12 shrink-0 rounded-(--ui-radius-bar) bg-background object-cover object-top" />
          ) : (
            <ScreenshotThumb variant="proto" className="h-20 w-12 shrink-0 rounded-[4px] border-0" />
          )}
          <span className="min-w-0 flex-1 font-medium text-foreground">{t('chat.viewPrototype')}</span>
          <ChevronRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden />
        </button>
        {m.state === 'draft' && (
          <ChatCardActions primary={{
            busy: act.isPending,
            children: t('chat.approve'),
            onClick: () => act.mutate({ taskId: m.taskId, action: 'approve' }, {
              onSuccess: () => toast.success(t('toast.approved', { task: m.taskId })),
            }),
          }} />
        )}
      </ChatCardInset>
    </ChatCard>
  )
}

// ---------- activity bar: who is working right now ----------

export function ActivityBar({ bots, onTaskClick }: { bots: Bot[]; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const busy = bots.filter((b) => b.activity && (b.status === 'working' || b.status === 'stuck' || b.status === 'waiting'))
  if (busy.length === 0) return null
  return (
    <div aria-label={t('chat.activity')} className="flex gap-2 overflow-x-auto border-t bg-background/95 px-3 py-2 no-scrollbar lg:px-6">
      {busy.map((b) => (
        <button
          key={b.id}
          onClick={() => b.currentTaskId && onTaskClick?.(b.currentTaskId)}
          className={cn('flex h-9 shrink-0 items-center gap-2 rounded-full border bg-card pr-3 pl-1 text-(length:--ui-text-detail) outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50', b.status === 'stuck' && 'border-destructive/40')}
        >
          <MemberAvatar bot={b} size={28} />
          <span className="font-medium">{b.name}</span>
          <span className="text-muted-foreground">{b.activity}</span>
        </button>
      ))}
    </div>
  )
}

// ---------- composer ----------

function isImeComposing(e: React.KeyboardEvent, composing: boolean): boolean {
  return composing || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229
}

function syncComposerHeight(el: HTMLTextAreaElement | null) {
  if (!el) return
  // Grows with its text up to 160px; only then does it scroll, so it is not a second scroller at rest.
  el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden'
  if (!el.value) {
    if (el.style.height) el.style.height = ''
    return
  }
  // Single-line typing stays at CSS min-height; only re-measure when wrapping or multi-line.
  if (!el.value.includes('\n') && el.scrollHeight <= el.clientHeight && !el.style.height) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`
}

/**
 * One outer frame (U-43): images waiting to be sent and the inline notice sit inside it right above the textarea
 * (design t-13); the toolbar below holds the image picker and send. Paste, drop and the picker share one path.
 */
export function Composer({ conversationId, placeholder, top, onSent }: { onSent?: () => void; conversationId: string; placeholder: string; top?: ReactNode }) {
  const { t } = useTranslation()
  const storeDraft = useUi((s) => s.drafts[conversationId] ?? '')
  const setDraft = useUi((s) => s.setDraft)
  const quote = useQuoteDrafts((s) => s.byConversation[conversationId])
  const selectQuote = useQuoteDrafts((s) => s.select)
  const send = useSend()
  const pending = useAttachments((s) => s.byConv[conversationId] ?? EMPTY_PENDING)
  const hasNotice = useAttachments((s) => !!s.notice[conversationId])
  const waiting = useAttachments((s) => !!s.sendWhenReady[conversationId])
  const outbox = useOutbox((s) => s.byConv[conversationId] ?? EMPTY_OUTBOX)
  const sending = outbox.some((m) => m.status === 'sending')
  const isSending = waiting || sending
  const uploading = pending.some((p) => p.status === 'uploading')
  const taRef = useRef<HTMLTextAreaElement>(null)
  const composerFrame = useCallback(() => taRef.current?.closest<HTMLElement>('[data-testid=composer-frame]') ?? null, [])
  const fileRef = useRef<HTMLInputElement>(null)
  const composingRef = useRef(false)
  const [hasText, setHasText] = useState(() => storeDraft.trim() !== '')
  const lastSyncedRef = useRef(storeDraft)
  const syncTimerRef = useRef(0)
  const prevConvRef = useRef(conversationId)
  const focusInput = useCallback(() => taRef.current?.focus({ preventScroll: true }), [])
  const group = conversationId.startsWith('group:')
  const onTextChange = useCallback((el: HTMLTextAreaElement) => {
    const val = el.value
    setHasText(val.trim() !== '')
    syncComposerHeight(el)
    window.clearTimeout(syncTimerRef.current)
    syncTimerRef.current = window.setTimeout(() => {
      lastSyncedRef.current = val
      setDraft(conversationId, val)
    }, 150)
  }, [conversationId, setDraft])
  const mention = useMentionPicker({
    projectId: group ? conversationId.slice('group:'.length) : '',
    enabled: group,
    inputRef: taRef,
    onTextChange,
    resetKey: conversationId,
  })
  const mentionListId = useMentionListId()

  const flushDraft = useCallback(() => {
    window.clearTimeout(syncTimerRef.current)
    syncTimerRef.current = 0
    const val = taRef.current?.value
    if (val !== undefined && val !== lastSyncedRef.current) {
      lastSyncedRef.current = val
      setDraft(conversationId, val)
    }
  }, [conversationId, setDraft])

  useLayoutEffect(() => {
    const el = taRef.current
    if (!el) return
    if (prevConvRef.current !== conversationId) {
      prevConvRef.current = conversationId
      el.value = storeDraft
      lastSyncedRef.current = storeDraft
      setHasText(storeDraft.trim() !== '')
      syncComposerHeight(el)
      return
    }
    if (storeDraft !== lastSyncedRef.current) {
      el.value = storeDraft
      lastSyncedRef.current = storeDraft
      setHasText(storeDraft.trim() !== '')
      syncComposerHeight(el)
    }
  }, [conversationId, storeDraft])

  useEffect(() => () => {
    window.clearTimeout(syncTimerRef.current)
    const val = taRef.current?.value
    if (val !== undefined && val !== lastSyncedRef.current) {
      setDraft(conversationId, val)
    }
  }, [conversationId, setDraft])

  const deliverNow = () => {
    flushDraft()
    const inFlight = (useOutbox.getState().byConv[conversationId] ?? EMPTY_OUTBOX).some((m) => m.status === 'sending')
    if (inFlight) return
    const st = useAttachments.getState()
    const images = (st.byConv[conversationId] ?? EMPTY_PENDING).flatMap((p) => (p.status === 'done' && p.image ? [p.image] : []))
    const text = (taRef.current?.value ?? useUi.getState().drafts[conversationId] ?? '').trim()
    if (!text && images.length === 0) return
    const quoted = useQuoteDrafts.getState().byConversation[conversationId]
    const replyToMessageId = quoted?.id
    if (quoted?.excerpt) useQuoteDrafts.getState().rememberExcerpt(excerptKey(conversationId, quoted.id, text), quoted.summary)
    window.clearTimeout(syncTimerRef.current)
    syncTimerRef.current = 0
    lastSyncedRef.current = ''
    if (taRef.current) {
      taRef.current.value = ''
      syncComposerHeight(taRef.current)
    }
    setHasText(false)
    setDraft(conversationId, '')
    selectQuote(conversationId)
    st.clear(conversationId)
    st.setNotice(conversationId, null)
    const target = mention.selected
    mention.reset()
    send({ conversationId, text, images, replyToMessageId, ...(group && target ? { to: target.botId, intent: 'mention' as const } : {}) })
    onSent?.()
  }
  const blockedByFailed = () =>
    useAttachments.getState().setNotice(conversationId, { title: '还有图片没传上去，消息没有发出', detail: '点缩略图上的「重试」，或者移除它再发送。文字都还在' })
  const submit = () => {
    flushDraft()
    const att = useAttachments.getState()
    const inFlight = (useOutbox.getState().byConv[conversationId] ?? EMPTY_OUTBOX).some((m) => m.status === 'sending')
    if (inFlight || att.sendWhenReady[conversationId]) return
    const list = att.byConv[conversationId] ?? EMPTY_PENDING
    const text = (taRef.current?.value ?? useUi.getState().drafts[conversationId] ?? '').trim()
    if (!text && list.length === 0) return
    if (list.some((p) => p.status === 'failed')) return blockedByFailed()
    // Still uploading: send by itself once the uploads finish (the button shows it is waiting).
    if (list.some((p) => p.status === 'uploading')) return att.setSendWhenReady(conversationId, true)
    deliverNow()
  }
  useEffect(() => {
    if (!waiting || pending.some((p) => p.status === 'uploading')) return
    useAttachments.getState().setSendWhenReady(conversationId, false)
    if (pending.some((p) => p.status === 'failed')) blockedByFailed()
    else deliverNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, pending])

  const hasContent = hasText || pending.length > 0
  const isEmpty = !hasContent && !isSending
  const canSend = hasContent && !isSending
  const sendLabel = waiting ? t('chat.sendWhenUploaded') : isSending ? t('chat.sending') : t('chat.send')
  return (
    <div className={cn('pb-safe', group && 'group-chat-composer')}>
      {top}
      <form
        className={cn('pt-1 pb-3.5 lg:pb-4', group ? 'group-chat-column' : 'chat-column-inset')}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {group && <MentionPanel picker={mention} listId={mentionListId} anchor={composerFrame} />}
        {quote && <ComposerQuote quote={quote} onRemove={() => {
          selectQuote(conversationId)
          focusInput()
        }} />}
        <div data-testid="composer-frame" className="iris-composer">
          <AttachTray conversationId={conversationId} onFocusInput={focusInput} />
          <AttachNoticeBar conversationId={conversationId} onFocusInput={focusInput} />
          {group && <MentionCapsule picker={mention} />}
          <div className="flex items-end gap-(--ui-space-8)">
          <button type="button" className="iris-composer-attach" aria-label={t('chat.addImage')} title={t('chat.addImage')} onClick={() => fileRef.current?.click()}>
            <Plus aria-hidden />
          </button>
          <textarea
            ref={taRef}
            id={`composer-input-${conversationId}`}
            rows={1}
            defaultValue={storeDraft}
            onChange={(e) => {
              onTextChange(e.target)
              mention.detect(e.target)
            }}
            onSelect={(e) => mention.open && mention.detect(e.currentTarget)}
            onBlur={() => {
              flushDraft()
              // Phones pick from a sheet that takes focus; it closes the picker itself.
              if (!window.matchMedia('(max-width: 768px)').matches) mention.close()
            }}
            onCompositionStart={() => {
              composingRef.current = true
              mention.compositionProps.onCompositionStart()
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false
              mention.compositionProps.onCompositionEnd(e)
            }}
            onKeyDown={(e) => {
              if (mention.onKeyDown(e)) return
              if (e.key === 'Escape' && useQuoteDrafts.getState().byConversation[conversationId] && !isImeComposing(e, composingRef.current)) {
                e.preventDefault()
                selectQuote(conversationId)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                if (isImeComposing(e, composingRef.current)) return
                e.preventDefault()
                submit()
              }
            }}
            onPaste={(e) => {
              // Files on the clipboard become attachments; plain text keeps the browser's own paste.
              const data = e.clipboardData
              const direct = Array.from(data?.files ?? [])
              const files =
                direct.length > 0
                  ? direct
                  : Array.from(data?.items ?? [])
                      .map((item) => item.getAsFile())
                      .filter((f): f is File => !!f)
              if (files.length === 0) return
              e.preventDefault()
              addImageFiles(conversationId, files)
            }}
            placeholder={placeholder}
            aria-label={placeholder}
            aria-invalid={hasNotice || undefined}
            aria-controls={mention.open && mention.options.length ? mentionListId : undefined}
            aria-activedescendant={mention.open && mention.options[mention.active] ? `${mentionListId}-${mention.options[mention.active].botId}` : undefined}
            aria-describedby={[`composer-hint-${conversationId}`, hasNotice && `attach-notice-${conversationId}`, quote && 'composer-quote'].filter(Boolean).join(' ')}
            className="block max-h-40 min-h-9 min-w-0 flex-1 resize-none self-center overflow-y-hidden border-0 bg-transparent px-3 py-(--ui-space-6) text-(length:--ui-text-chat) leading-[22px] text-(--ui-ink-1) outline-none placeholder:text-(--iris-muted)"
          />
          {pending.length > 0 && (
            <span data-testid="attach-count" aria-live="polite" className="sr-only">
              {uploading ? t('chat.uploadingImages') : t('chat.imageCount', { count: pending.length, max: MAX_IMAGES })}
            </span>
          )}
          <span id={`composer-hint-${conversationId}`} className="sr-only">{t('chat.imageHint')}</span>
          {group && <button type="button" className="iris-composer-tool" data-desktop-only aria-label="提及成员" onClick={() => {
            const el = taRef.current
            if (!el) return
            const at = el.selectionStart ?? el.value.length
            el.setRangeText(at > 0 && !/\s$/.test(el.value.slice(0, at)) ? ' @' : '@', at, el.selectionEnd ?? at, 'end')
            el.focus()
            onTextChange(el)
            mention.detect(el)
          }}><AtSign aria-hidden /></button>}
          <EmojiButton onPick={emoji => {
            const el = taRef.current
            if (!el) return
            const at = el.selectionStart ?? el.value.length
            el.setRangeText(emoji, at, el.selectionEnd ?? at, 'end')
            el.focus()
            onTextChange(el)
          }} />
          <Tooltip disabled={!isEmpty}>
            <TooltipTrigger
              render={
                <button
                  type="submit"
                  className="iris-composer-send"
                  aria-label={sendLabel}
                  aria-busy={isSending || undefined}
                  aria-disabled={!canSend || undefined}
                  disabled={isSending}
                />
              }
            >
              {isSending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
            </TooltipTrigger>
            <TooltipContent align="end">{t('chat.emptySendHint')}</TooltipContent>
          </Tooltip>
          </div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          hidden
          data-testid="image-input"
          onChange={(e) => {
            addImageFiles(conversationId, Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </form>
    </div>
  )
}
