import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { AlertCircle, ArrowDown, ArrowUp, Check, CheckCircle2, ChevronDown, ChevronRight, CircleHelp, CornerDownRight, FileCheck2, FileText, ImageIcon, ImagePlus, Link2, Loader2, RotateCw, X, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Pill, TimeAgo } from '@/components/common'
import { BotAvatar, type AvatarMood } from '@/components/bot/avatar'
import { CodeDesignCard, isCodeDesign } from '@/components/design/card'
import { ScreenshotThumb } from '@/components/task/screens'
import { useAllBots, useDecide, useRetrySend, useSend, useTaskAction } from '@/lib/queries'
import { api } from '@/lib/backend'
import { Markdown } from './markdown'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, TaskRef, cardRowClass } from './card'
import { AttachNoticeBar, AttachTray, BubbleImages } from './images'
import { addImageFiles, restoredImageCount, restoreImages } from '@/lib/attach'
import { IMAGE_ACCEPT, MAX_IMAGES } from '@/lib/images'
import { EMPTY_PENDING, useAttachments } from '@/store/attachments'
import { useOutbox } from '@/store/outbox'
import { useUi } from '@/store/ui'
import type { Author, Bot, DecisionCardMessage, DispatchMessage, Message, PrototypeCardMessage, ProgressMessage, ResultCardMessage, TextMessage } from '@/lib/types'

// ---------- authors ----------

export function moodOf(bot?: Bot): AvatarMood {
  if (!bot) return 'idle'
  if (bot.role === 'pm' && bot.status === 'working') return 'thinking'
  return bot.status
}

function useBotLookup(projectId?: string) {
  const bots = useAllBots()
  const list = bots.data ?? []
  const pm = list.find((b) => b.role === 'pm' && b.projectId === projectId)
  return (author: Author | string): Bot | undefined => {
    if (author === 'pm') return pm
    if (author.startsWith('bot:')) return list.find((b) => b.id === author.slice(4))
    return list.find((b) => b.id === author)
  }
}

/** Avatar for any author; bots open their detail sheet when tapped. */
export function AuthorAvatar({ author, bot, size = 32 }: { author: Author; bot?: Bot; size?: number }) {
  const { t } = useTranslation()
  const openBot = useUi((s) => s.openBot)
  if (author === 'inbox') return <BotAvatar role="inbox" seed={9} shape="squircle" size={size} />
  if (!bot) return <span className="inline-block rounded-full bg-muted" style={{ width: size, height: size }} />
  return (
    <button onClick={() => openBot(bot.id)} aria-label={t('bot.open', { name: bot.name })} className="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <BotAvatar role={bot.role} seed={bot.avatar.seed} shape={bot.avatar.shape} mood={moodOf(bot)} size={size} />
    </button>
  )
}

function Mention({ bot, you }: { bot?: Bot; you?: boolean }) {
  const { t } = useTranslation()
  const openBot = useUi((s) => s.openBot)
  if (you) return <span className="font-medium text-primary">@{t('chat.you')}</span>
  if (!bot) return null
  return (
    <button type="button" onClick={() => openBot(bot.id)} className="relative rounded-sm font-medium text-primary outline-none after:absolute after:inset-x-0 after:-inset-y-3.5 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
      @{bot.name}
    </button>
  )
}

// ---------- list ----------

function scrollParent(el: HTMLElement | null): HTMLElement {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return document.scrollingElement as HTMLElement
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
      raf = requestAnimationFrame(() => {
        // Right after mounting, scroll changes come from the page settling (route scroll reset, late
        // layout), not from the reader: hold the bottom instead of treating them as "scrolled up".
        if (Date.now() - mountedAt.current < 800) {
          if (sc.scrollHeight - sc.scrollTop - sc.clientHeight > 24) sc.scrollTo({ top: sc.scrollHeight, behavior: 'instant' })
          return
        }
        const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight <= 24
        following.current = atBottom
        setAway(!atBottom)
        if (atBottom) setUnseen(0)
      })
    }
    target.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      target.removeEventListener('scroll', onScroll)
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
  useEffect(() => {
    if (!enabled) return
    if (following.current) toBottom('instant')
    else setUnseen((n) => n + Math.max(0, count - seen.current))
    seen.current = count
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, count, enabled])
  // Content that grows after rendering (avatars, cards, fonts) keeps the reader at the bottom while following.
  useEffect(() => {
    if (!enabled || !list.current || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (following.current) toBottom('instant')
    })
    ro.observe(list.current)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, list])
  const jump = () => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    toBottom(reduce ? 'instant' : 'smooth')
    following.current = true
    setUnseen(0)
  }
  return { away: enabled && away, unseen, jump }
}

export function MessageList({
  messages,
  projectId,
  onTaskClick,
  autoScroll = false,
  jumpOffset = 'bottom-24',
}: {
  messages: Message[]
  projectId?: string
  onTaskClick?: (taskId: string) => void
  autoScroll?: boolean
  jumpOffset?: string
}) {
  const { t } = useTranslation()
  const lookup = useBotLookup(projectId)
  const retrySend = useRetrySend()
  const end = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const last = messages[messages.length - 1]
  const lastKey = last
    ? `${last.id}:${last.kind === 'progress' ? last.steps.findIndex((s) => s.state === 'active') + String(last.done) : last.kind === 'text' ? (last.localStatus ?? '') : ''}`
    : ''
  let latestSendingId = ''
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.kind === 'text' && m.author === 'user' && m.localStatus === 'sending') {
      latestSendingId = m.id
      break
    }
  }
  const follow = useFollowBottom(end, listRef, lastKey, messages.length, autoScroll, latestSendingId)

  return (
    <>
    <ol ref={listRef} role="log" className="space-y-1 px-3 py-4 lg:px-6" aria-live="polite">
      {messages.map((m, i) => {
        const prev = messages[i - 1]
        const firstOfRun = !prev || prev.author !== m.author || prev.kind === 'event' || m.at - prev.at > 10 * 60_000
        return (
          <li
            key={m.id}
            data-message-id={m.id}
            data-send-status={m.kind === 'text' ? m.localStatus : undefined}
            className={cn(firstOfRun && i > 0 && 'pt-3')}
          >
            <MessageRow message={m} bot={lookup(m.author)} lookup={lookup} showHead={firstOfRun} onTaskClick={onTaskClick} onRetry={retrySend} />
          </li>
        )
      })}
      <div ref={end} className="h-px [overflow-anchor:auto]" />
    </ol>
    {follow.away && (
      <div className={cn('pointer-events-none sticky z-10 flex justify-center', jumpOffset)}>
        <Button variant="outline" size="touch" onClick={follow.jump} className="pointer-events-auto rounded-full bg-popover shadow-[0_1px_2px_rgb(0_0_0/0.06),0_10px_26px_-6px_rgb(0_0_0/0.12)]">
          <ArrowDown />
          {follow.unseen > 0 ? t('chat.newMessages', { count: follow.unseen }) : t('chat.toBottom')}
        </Button>
      </div>
    )}
    </>
  )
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

function MessageRow({
  message: m,
  bot,
  lookup,
  showHead,
  onTaskClick,
  onRetry,
}: {
  message: Message
  bot?: Bot
  lookup: (a: string) => Bot | undefined
  showHead: boolean
  onTaskClick?: (id: string) => void
  onRetry?: RetryFn
}) {
  const { t } = useTranslation()
  if (m.kind === 'event') {
    return (
      <div className="flex justify-center py-1">
        <p className="max-w-[85%] text-center text-xs text-muted-foreground">
          {m.text} · <TimeAgo at={m.at} />
        </p>
      </div>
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
    const hasText = m.text.trim() !== '' || !!target
    return (
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex max-w-[86%] items-end gap-2 sm:max-w-[80%] lg:max-w-xl">
          {sending && <SendingIndicator />}
          <div
            aria-busy={sending || undefined}
            className={cn(
              'min-w-0 overflow-hidden rounded-2xl rounded-ee-md text-[15px]',
              failed
                ? 'border border-[color-mix(in_oklch,var(--destructive)_35%,var(--border))] bg-card text-foreground'
                : 'bg-primary text-primary-foreground',
            )}
          >
            {images.length > 0 && <BubbleImages images={images} tone={failed ? 'card' : 'primary'} />}
            {hasText && (
              <div className={cn('px-3.5', images.length > 0 ? 'pt-0.5 pb-2' : 'py-2')}>
                <Markdown
                  text={m.text}
                  tone={failed ? 'card' : 'primary'}
                  lead={
                    target && (
                      <span className={cn('font-medium', failed ? 'text-primary' : 'opacity-80')}>
                        @{target.name}
                      </span>
                    )
                  }
                />
              </div>
            )}
          </div>
        </div>
        {noVision && <NoVisionActions m={m} onRetry={onRetry} />}
        {failed && !noVision && (
          <div role="alert" className="flex max-w-[86%] flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs text-destructive sm:max-w-[80%] lg:max-w-xl">
            <span className="inline-flex items-center gap-1">
              <AlertCircle className="size-3.5 shrink-0" aria-hidden />
              <span>{m.localError ? t('chat.sendFailedReason', { reason: m.localError }) : t('chat.sendFailed')}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="default"
              onClick={() => onRetry?.(m.conversationId, m.id)}
              className="min-h-8 border-[color-mix(in_oklch,var(--destructive)_35%,var(--border))] text-xs text-foreground [@media(pointer:coarse)]:min-h-11"
            >
              <RotateCw data-icon="inline-start" className="size-3.5" aria-hidden />
              {t('chat.retrySend')}
            </Button>
          </div>
        )}
      </div>
    )
  }
  const name = m.author === 'inbox' ? t('role.inbox') : bot?.name ?? ''
  if (m.kind === 'progress') {
    // Thinking is not a message: the avatar and one quiet line, no name, time or bubble.
    return (
      <div className="flex items-start gap-2.5">
        <div className="flex min-h-11 w-8 shrink-0 items-center">{showHead && <AuthorAvatar author={m.author} bot={bot} />}</div>
        <ProgressLine m={m} />
      </div>
    )
  }
  return (
    <div className="flex gap-2.5">
      <div className="w-8 shrink-0">{showHead && <AuthorAvatar author={m.author} bot={bot} />}</div>
      <div className="min-w-0 max-w-[88%] flex-1 lg:max-w-xl">
        {showHead && (
          <div className="mb-1 flex items-baseline gap-2">
            <span className="text-[13px] font-medium">{name}</span>
            {bot && <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>}
            <TimeAgo at={m.at} />
          </div>
        )}
        {m.kind === 'text' && <TextBubble m={m} lookup={lookup} onTaskClick={onTaskClick} />}
        {m.kind === 'dispatch' && <DispatchCard m={m} to={lookup(m.to)} onTaskClick={onTaskClick} />}
        {m.kind === 'result' && <ResultCard m={m} onTaskClick={onTaskClick} />}
        {m.kind === 'decision' && <DecisionCard m={m} onTaskClick={onTaskClick} />}
        {m.kind === 'prototype' && <PrototypeCard m={m} onTaskClick={onTaskClick} />}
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
function NoVisionActions({ m, onRetry }: { m: TextMessage; onRetry?: RetryFn }) {
  const { t } = useTranslation()
  const images = m.images ?? []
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
      <p role="alert" className="flex items-start gap-1 text-end text-xs text-destructive">
        <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>{m.localError || t('chat.noVision')}</span>
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Link to="/settings" className="inline-flex min-h-8 items-center rounded-lg px-2.5 text-xs text-primary hover:bg-accent [@media(pointer:coarse)]:min-h-11">
          {t('chat.openModelSettings')}
        </Link>
        <Button type="button" variant="ghost" size="default" onClick={backToEdit} className="min-h-8 text-xs [@media(pointer:coarse)]:min-h-11">
          {t('chat.backToEdit')}
        </Button>
        {m.text.trim() && (
          <Button type="button" variant="outline" size="default" onClick={textOnly} className="min-h-8 text-xs [@media(pointer:coarse)]:min-h-11">
            {t('chat.sendTextOnly')}
          </Button>
        )}
        <Button type="button" size="default" onClick={() => onRetry?.(m.conversationId, m.id)} className="min-h-8 text-xs [@media(pointer:coarse)]:min-h-11">
          <RotateCw data-icon="inline-start" className="size-3.5" aria-hidden />
          {t('chat.retrySendFull')}
        </Button>
      </div>
    </div>
  )
}

function TextBubble({ m, lookup, onTaskClick }: { m: TextMessage; lookup: (a: string) => Bot | undefined; onTaskClick?: (id: string) => void }) {
  const images = m.images ?? []
  const hasText = m.text.trim() !== '' || !!m.to || !!m.taskId
  return (
    <div className="inline-block max-w-full min-w-0 overflow-hidden rounded-2xl rounded-ss-md border bg-card text-[15px]" aria-busy={m.streaming || undefined}>
      {images.length > 0 && <BubbleImages images={images} tone="card" />}
      {hasText && (
        <div className={cn('px-3.5', images.length > 0 ? 'pt-0.5 pb-2' : 'py-2')}>
          <Markdown
            text={m.text}
            streaming={m.streaming}
            lead={m.to && <Mention bot={m.to === 'user' ? undefined : lookup(m.to)} you={m.to === 'user'} />}
            trail={m.taskId && <TaskRef id={m.taskId} onClick={onTaskClick} />}
          />
        </div>
      )}
    </div>
  )
}

// ---------- cards (frontend-spec §4.3) ----------

/** PM handing a task to a bot: an @mention plus the brief's summary, like a message in a work group. */
function DispatchCard({ m, to, onTaskClick }: { m: DispatchMessage; to?: Bot; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <ChatCard>
      <ChatCardText>
        <p className="text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          <Mention bot={to} /> {m.rework ? t('chat.dispatchRework', { task: m.taskId }) : t('chat.dispatch', { task: m.taskId })}
        </p>
        <ChatCardTitle>{m.title}</ChatCardTitle>
        {m.note && <ChatCardBody>{m.note}</ChatCardBody>}
      </ChatCardText>
      <ChatCardInset>
        <button type="button" onClick={() => onTaskClick?.(m.taskId)} className={cardRowClass}>
          <FileText className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t('chat.brief', { count: m.criteria })}</span>
          <span className="shrink-0 font-mono text-xs">{m.taskId}</span>
          <ChevronRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden />
        </button>
      </ChatCardInset>
    </ChatCard>
  )
}

/** PM thinking: a quiet line of text next to its avatar (no bubble), shimmering while it works;
 * tap to see the steps. Once done it settles into a muted one-line summary. */
function ProgressLine({ m }: { m: ProgressMessage }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const active = m.steps.find((s) => s.state === 'active')
  return (
    <div className="min-w-0">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={t('chat.steps')}
        className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {m.done ? (
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            <Check className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{m.summary}</span>
          </span>
        ) : (
          <span className="shimmer-text truncate text-[15px]" aria-live="polite">{active?.label ?? t('chat.thinking')}</span>
        )}
        <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-150', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ol className="mb-1 ml-1 space-y-1.5 border-l pl-3" aria-label={t('chat.steps')}>
          {m.steps.map((s) => (
            <li key={s.label} className="flex items-center gap-2 text-[13px]">
              {s.state === 'done' ? <Check className="size-3.5 text-muted-foreground" /> : s.state === 'active' ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : <span className="mx-[3px] size-2 rounded-full border border-muted-foreground/50" />}
              <span className={s.state === 'done' ? 'text-muted-foreground' : s.state === 'todo' ? 'text-muted-foreground/60' : undefined}>{s.label}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function ResultCard({ m, onTaskClick }: { m: ResultCardMessage; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const [done, setDone] = useState<string | null>(null)
  const run = (id: string) => {
    act.mutate(
      { taskId: m.taskId, action: id },
      {
        onSuccess: () => {
          setDone(id)
          if (id === 'merge') toast.success(t('toast.merged', { task: m.taskId }))
          else toast(t('toast.done'))
        },
      },
    )
  }
  // Heavy last: the primary action sits against the right edge (A-01).
  const actions = [...(m.actions ?? [])].sort((x, y) => Number(!!x.primary) - Number(!!y.primary))
  const evidence = m.evidence ?? []
  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText>
        <ChatCardMeta>
          <TaskRef id={m.taskId} onClick={onTaskClick} />
          {m.phase !== 'result' && <Pill tone="neutral">{m.phase === 'ack' ? t('chat.phaseAck') : t('chat.phaseProgress')}</Pill>}
          {m.outcome === 'pass' && (
            <Pill tone="success">
              <CheckCircle2 className="size-3.5" aria-hidden />
              {t('chat.outcomePass')}
            </Pill>
          )}
          {m.outcome === 'fail' && (
            <Pill tone="destructive">
              <XCircle className="size-3.5" aria-hidden />
              {t('chat.outcomeFail')}
            </Pill>
          )}
        </ChatCardMeta>
        <ChatCardTitle>{m.headline}</ChatCardTitle>
        {m.detail && <ChatCardBody>{m.detail}</ChatCardBody>}
        {done && (
          <p className="flex items-center gap-1 text-[13px] text-muted-foreground">
            <Check className="size-3.5 shrink-0" aria-hidden />
            {t('chat.handled')}
          </p>
        )}
      </ChatCardText>
      {(evidence.length > 0 || (actions.length > 0 && !done)) && (
        <ChatCardInset>
          {evidence.length > 0 && (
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
                      <img
                        src={api.artifactUrl(e.artifactId)}
                        alt=""
                        loading="lazy"
                        className={cn('rounded-[4px] bg-background object-cover', Number(e.viewport) > 600 ? 'h-24 w-40 object-left-top' : 'h-24 w-14 object-top')}
                      />
                    ) : (
                      <ScreenshotThumb variant={m.outcome === 'fail' ? 'fail' : 'impl'} className="h-24 w-14 rounded-[4px] border-0" />
                    )}
                    <span className="max-w-40 truncate px-0.5 text-[11px] text-muted-foreground">{e.label}</span>
                  </button>
                ) : (
                  <button key={e.label} type="button" onClick={() => onTaskClick?.(m.taskId)} className={cn(cardRowClass, 'w-auto shrink-0 text-xs')}>
                    {e.kind === 'checks' ? <FileCheck2 className="size-3.5 shrink-0" aria-hidden /> : <Link2 className="size-3.5 shrink-0" aria-hidden />}
                    <span className="whitespace-nowrap">{e.label}</span>
                  </button>
                ),
              )}
            </div>
          )}
          {actions.length > 0 && !done && (
            <ChatCardActions>
              {actions.map((a) => (
                <Button key={a.id} type="button" variant={a.primary ? 'default' : 'outline'} size="touch" disabled={act.isPending} onClick={() => run(a.id)}>
                  {a.label}
                </Button>
              ))}
            </ChatCardActions>
          )}
        </ChatCardInset>
      )}
    </ChatCard>
  )
}

function DecisionCard({ m, onTaskClick }: { m: DecisionCardMessage; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const decide = useDecide()
  return (
    <ChatCard busy={decide.isPending}>
      <ChatCardText>
        <ChatCardMeta>
          {m.taskId && <TaskRef id={m.taskId} onClick={onTaskClick} />}
          {m.chosen ? (
            <Pill tone="success">
              <CheckCircle2 className="size-3.5" aria-hidden />
              {t('chat.chosen')}
            </Pill>
          ) : (
            <Pill tone="warning">
              <CircleHelp className="size-3.5" aria-hidden />
              {t('chat.decisionPending')}
            </Pill>
          )}
        </ChatCardMeta>
        <ChatCardTitle>{m.question}</ChatCardTitle>
      </ChatCardText>
      <ChatCardInset>
        {m.options.map((o) => {
          const isChosen = m.chosen === o.id
          return (
            <button
              key={o.id}
              type="button"
              disabled={!!m.chosen || decide.isPending}
              aria-pressed={m.chosen ? isChosen : undefined}
              onClick={() => decide.mutate({ decisionId: m.decisionId, optionId: o.id }, { onSuccess: () => toast.success(t('toast.chosen', { option: o.label })) })}
              className={cn(
                cardRowClass,
                'flex-col items-start gap-0.5 py-2.5 disabled:cursor-default',
                m.chosen ? 'hover:bg-muted hover:text-muted-foreground' : '',
                m.chosen && !isChosen && 'bg-transparent opacity-60 hover:bg-transparent',
              )}
            >
              <span className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 text-[15px] font-medium text-foreground [overflow-wrap:anywhere]">{o.label}</span>
                {o.recommended && !m.chosen && <Pill tone="primary">{t('chat.recommended')}</Pill>}
                {isChosen && (
                  <Pill tone="success">
                    <Check className="size-3.5" aria-hidden />
                    {t('chat.chosen')}
                  </Pill>
                )}
              </span>
              {o.detail && <span className="leading-relaxed [overflow-wrap:anywhere]">{o.detail}</span>}
            </button>
          )
        })}
      </ChatCardInset>
    </ChatCard>
  )
}

function PrototypeCard({ m, onTaskClick }: { m: PrototypeCardMessage; onTaskClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const navigate = useNavigate()
  if (isCodeDesign(m)) {
    return (
      <CodeDesignCard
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
        variant="chat"
        onOpenPreview={m.site ? () => navigate({ to: '/proto/$protoId', params: { protoId: m.prototypeId }, search: { task: m.taskId } }) : undefined}
      />
    )
  }
  const open = () => navigate({ to: '/proto/$protoId', params: { protoId: m.prototypeId }, search: { task: m.taskId } })
  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText>
        <ChatCardMeta>
          <TaskRef id={m.taskId} onClick={onTaskClick} />
          <Pill tone={m.state === 'approved' ? 'success' : m.state === 'draft' ? 'warning' : 'neutral'} className="tabular-nums">
            {m.state === 'approved' ? <CheckCircle2 className="size-3.5" aria-hidden /> : m.state === 'rejected' ? <XCircle className="size-3.5" aria-hidden /> : <ImageIcon className="size-3.5" aria-hidden />}
            {m.state === 'approved' ? t('chat.approved') : m.state === 'rejected' ? t('design.versionRejected', { v: m.version }) : m.state === 'skipped' ? t('task.design.skipped') : t('chat.version', { v: m.version })}
          </Pill>
        </ChatCardMeta>
        {m.note && <ChatCardBody className="text-[15px] text-foreground">{m.note}</ChatCardBody>}
      </ChatCardText>
      <ChatCardInset>
        <button type="button" onClick={open} className={cn(cardRowClass, 'gap-3 p-1.5 pe-3')}>
          {m.screenshot ? (
            <img src={api.artifactUrl(m.screenshot)} alt="" loading="lazy" className="h-20 w-12 shrink-0 rounded-[4px] bg-background object-cover object-top" />
          ) : (
            <ScreenshotThumb variant="proto" className="h-20 w-12 shrink-0 rounded-[4px] border-0" />
          )}
          <span className="min-w-0 flex-1 font-medium text-foreground">{t('chat.viewPrototype')}</span>
          <ChevronRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden />
        </button>
        {m.state === 'draft' && (
          <ChatCardActions>
            <Button type="button" size="touch" disabled={act.isPending} onClick={() => act.mutate({ taskId: m.taskId, action: 'approve' }, { onSuccess: () => toast.success(t('toast.approved', { task: m.taskId })) })}>
              {t('chat.approve')}
            </Button>
          </ChatCardActions>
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
          className={cn('flex h-9 shrink-0 items-center gap-2 rounded-full border bg-card pr-3 pl-1 text-[13px] outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50', b.status === 'stuck' && 'border-destructive/40')}
        >
          <BotAvatar role={b.role} seed={b.avatar.seed} shape={b.avatar.shape} mood={moodOf(b)} size={28} />
          <span className="font-medium">{b.name}</span>
          <span className="text-muted-foreground">{b.activity}</span>
        </button>
      ))}
    </div>
  )
}

// ---------- composer ----------

/**
 * One outer frame (U-43): images waiting to be sent and the inline notice sit inside it right above the textarea
 * (design t-13); the toolbar below holds the image picker, @ and send. Paste, drop and the picker share one path.
 */
export function Composer({ conversationId, placeholder, bots, top }: { conversationId: string; placeholder: string; bots?: Bot[]; top?: ReactNode }) {
  const { t } = useTranslation()
  const draft = useUi((s) => s.drafts[conversationId] ?? '')
  const setDraft = useUi((s) => s.setDraft)
  const [to, setTo] = useState<string | undefined>()
  const [picking, setPicking] = useState(false)
  const send = useSend()
  const target = bots?.find((b) => b.id === to)
  const pending = useAttachments((s) => s.byConv[conversationId] ?? EMPTY_PENDING)
  const hasNotice = useAttachments((s) => !!s.notice[conversationId])
  const waiting = useAttachments((s) => !!s.sendWhenReady[conversationId])
  const uploading = pending.some((p) => p.status === 'uploading')
  const taRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const focusInput = useCallback(() => taRef.current?.focus({ preventScroll: true }), [])

  const deliverNow = () => {
    const st = useAttachments.getState()
    const images = (st.byConv[conversationId] ?? EMPTY_PENDING).flatMap((p) => (p.status === 'done' && p.image ? [p.image] : []))
    const text = (useUi.getState().drafts[conversationId] ?? '').trim()
    if (!text && images.length === 0) return
    setDraft(conversationId, '')
    st.clear(conversationId)
    st.setNotice(conversationId, null)
    send({ conversationId, text, to, images })
  }
  const blockedByFailed = () =>
    useAttachments.getState().setNotice(conversationId, { title: '还有图片没传上去，消息没有发出', detail: '点缩略图上的「重试」，或者移除它再发送。文字都还在' })
  const submit = () => {
    const list = useAttachments.getState().byConv[conversationId] ?? EMPTY_PENDING
    if (!draft.trim() && list.length === 0) return
    if (list.some((p) => p.status === 'failed')) return blockedByFailed()
    // Still uploading: send by itself once the uploads finish (the button shows it is waiting).
    if (list.some((p) => p.status === 'uploading')) return useAttachments.getState().setSendWhenReady(conversationId, true)
    deliverNow()
  }
  useEffect(() => {
    if (!waiting || pending.some((p) => p.status === 'uploading')) return
    useAttachments.getState().setSendWhenReady(conversationId, false)
    if (pending.some((p) => p.status === 'failed')) blockedByFailed()
    else deliverNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, pending])

  const mentionable = bots?.filter((b) => b.role !== 'pm') ?? []
  // Phones: the keyboard's return key makes a new line, the button sends (ui-spec F-06).
  const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const canSend = (draft.trim() !== '' || pending.length > 0) && !waiting
  return (
    <div className="pb-safe sticky bottom-0 z-10 bg-background/95 backdrop-blur">
      {top}
      {picking && mentionable.length > 0 && (
        <ul className="flex gap-2 overflow-x-auto border-t px-3 py-2 no-scrollbar lg:px-6" aria-label={t('chat.mentionPick')}>
          {mentionable.map((b) => (
            <li key={b.id}>
              <button
                onClick={() => {
                  setTo(b.id)
                  setPicking(false)
                }}
                className="flex h-11 shrink-0 items-center gap-2 rounded-full border bg-card pr-3 pl-1.5 text-[13px] hover:bg-accent"
              >
                <BotAvatar role={b.role} seed={b.avatar.seed} shape={b.avatar.shape} mood={moodOf(b)} size={30} />
                {b.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="border-t p-2 lg:px-6 lg:pt-3 lg:pb-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {target && (
          <div className="flex items-center gap-2 px-1 pb-2 text-[13px]">
            <CornerDownRight className="size-4 text-muted-foreground" />
            <span>
              {t('chat.toBot')} <span className="font-medium text-primary">@{target.name}</span>
            </span>
            <button type="button" onClick={() => setTo(undefined)} aria-label={t('chat.clearMention')} className="ml-auto flex size-8 items-center justify-center rounded-full hover:bg-accent">
              <X className="size-4" />
            </button>
          </div>
        )}
        <div data-testid="composer-frame" className="rounded-2xl border bg-card p-2 transition-shadow focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <AttachTray conversationId={conversationId} onFocusInput={focusInput} />
          <AttachNoticeBar conversationId={conversationId} onFocusInput={focusInput} />
          <textarea
            ref={taRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(conversationId, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && !coarse) {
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
            placeholder={target ? t('chat.placeholderBot', { name: target.name }) : placeholder}
            aria-label={placeholder}
            aria-invalid={hasNotice || undefined}
            aria-describedby={hasNotice ? `composer-hint-${conversationId} attach-notice-${conversationId}` : `composer-hint-${conversationId}`}
            className="block max-h-40 min-h-10 w-full resize-none border-0 bg-transparent px-2 py-1.5 leading-normal outline-none [field-sizing:content] placeholder:text-muted-foreground"
          />
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon" aria-label={t('chat.addImage')} title={t('chat.addImage')} onClick={() => fileRef.current?.click()} className="text-muted-foreground [@media(pointer:coarse)]:size-11">
              <ImagePlus className="size-5" />
            </Button>
            {mentionable.length > 0 && (
              <Button type="button" variant="ghost" size="icon" aria-label={t('chat.mention')} aria-expanded={picking} onClick={() => setPicking((v) => !v)} className="text-[17px] font-semibold text-muted-foreground [@media(pointer:coarse)]:size-11">
                @
              </Button>
            )}
            {pending.length > 0 && (
              <span data-testid="attach-count" aria-live="polite" className="shrink-0 ps-1 text-xs text-muted-foreground tabular-nums">
                {uploading ? t('chat.uploadingImages') : t('chat.imageCount', { count: pending.length, max: MAX_IMAGES })}
              </span>
            )}
            <span
              id={`composer-hint-${conversationId}`}
              className={cn(
                'min-w-0 flex-1 truncate ps-1.5 text-xs text-muted-foreground',
                pending.length > 0 ? 'hidden sm:inline' : '[@media(pointer:coarse)]:invisible',
              )}
            >
              {t('chat.imageHint')}
            </span>
            <Button
              type="submit"
              size="icon"
              className="ms-auto size-9 rounded-full [@media(pointer:coarse)]:size-11"
              aria-label={waiting ? t('chat.sendWhenUploaded') : t('chat.send')}
              aria-busy={waiting || undefined}
              disabled={!canSend}
            >
              {waiting ? <Loader2 className="animate-spin" /> : <ArrowUp />}
            </Button>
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
