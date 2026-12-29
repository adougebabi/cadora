import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { readableDraftOutcome } from '@/lib/draft-outcome'
import { Copy, ListPlus, MessageSquareReply, Quote, Reply, UserRound, X } from 'lucide-react'
import { create } from 'zustand'
import { BotAvatar } from '@/components/bot/avatar'
import { Pill } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Action } from '@/components/patterns'
import { toPlainText } from '@/lib/markdown'
import type { Bot, Message, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { commitCardTitle } from './replies'

/**
 * What a quote block shows (I-209). Only the directly quoted message is kept: its own quote block is never
 * carried over, so quotes never nest.
 */
export interface QuotePreview {
  id: string
  author: string
  own: boolean
  bot?: Bot
  /** Structured bot card: show speaker · task chip + card title only. */
  card: boolean
  taskId?: string
  at?: number
  /** Card title, the first core sentence of a long message, or the selected excerpt. */
  summary: string
  excerpt?: boolean
}

interface QuoteDrafts {
  byConversation: Partial<Record<string, QuotePreview>>
  /** Excerpts quoted in this session, keyed by conversation|replyTo|text, so the sent block keeps the selected words. */
  sentExcerpts: Partial<Record<string, string>>
  select: (conversationId: string, quote?: QuotePreview) => void
  rememberExcerpt: (key: string, excerpt: string) => void
}

// Sent excerpts outlive a reload: a reply keeps showing the exact passage it quoted.
const EXCERPTS_KEY = 'cadora.quote-excerpts'
const EXCERPTS_MAX = 300
function readExcerpts(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(EXCERPTS_KEY) ?? '{}') as Record<string, string> } catch { return {} }
}
function writeExcerpts(excerpts: Record<string, string | undefined>) {
  const entries = Object.entries(excerpts)
  const kept = entries.length > EXCERPTS_MAX ? Object.fromEntries(entries.slice(-EXCERPTS_MAX)) : excerpts
  try { localStorage.setItem(EXCERPTS_KEY, JSON.stringify(kept)) } catch { /* storage full or blocked: keep them for this session */ }
  return kept
}

export const useQuoteDrafts = create<QuoteDrafts>((set) => ({
  byConversation: {},
  sentExcerpts: readExcerpts(),
  select: (conversationId, quote) => set(({ byConversation }) => {
    if (quote) return { byConversation: { ...byConversation, [conversationId]: quote } }
    const next = { ...byConversation }
    delete next[conversationId]
    return { byConversation: next }
  }),
  rememberExcerpt: (key, excerpt) => set(({ sentExcerpts }) => ({ sentExcerpts: writeExcerpts({ ...sentExcerpts, [key]: excerpt }) })),
}))

export const excerptKey = (conversationId: string, replyTo: string, text: string) => `${conversationId}|${replyTo}|${text.trim()}`

export function canQuote(message: Message) {
  return Boolean(message.id && message.author && message.conversationId) &&
    message.kind !== 'progress' &&
    (message.kind !== 'text' || (typeof message.text === 'string' && !message.localStatus && !message.streaming)) &&
    (message.kind !== 'event' || typeof message.text === 'string')
}

/** Work line by line before flattening Markdown, so later paragraphs never enter the quote. */
export function firstCoreSentence(text: string) {
  const lines = text.split(/\r?\n/)
    .filter((line) => !/^\s*>|^\s*`{3}/.test(line))
    .map(toPlainText).filter(Boolean)
  const line = lines[0] ?? ''
  const end = line.search(/[。！？!?；;]|\.(?=\s|$)/)
  const sentence = end >= 0 ? line.slice(0, end + 1) : line
  return (sentence.length < line.length || lines.length > 1) && !/[.…]$/.test(sentence)
    ? sentence + '…' : sentence
}

/** Plain text of the whole message, for 复制 and 转任务. */
export function messagePlainText(message: Message) {
  switch (message.kind) {
    case 'text': {
      const m = readableDraftOutcome(message)
      return toPlainText(m.text || '') + (m.detail ? '\n' + toPlainText(m.detail) : '')
    }
    case 'event': return toPlainText(message.text)
    case 'dispatch': return [message.taskId, message.title].filter(Boolean).join(' ')
    case 'dispatch_batch': return message.items?.map((item) => `${item.taskId} ${item.title}`).join('\n') ?? ''
    case 'result': return [message.taskId, message.headline].filter(Boolean).join(' ')
    case 'decision': return message.question
    case 'prototype': return [message.taskId, message.note].filter(Boolean).join(' ')
    case 'investigation': return message.title
    default: return ''
  }
}

export function authorName(author: string, lookup: (author: string) => Bot | undefined, user?: string) {
  return lookup(author)?.name ?? (
    author === 'user' ? user || '用户'
      : author === 'system' ? '系统'
        : author === 'inbox' ? '收件箱'
          : author === 'pm' ? 'PM Bot' : author.replace(/^bot:/, '')
  )
}

export function quotePreview(message: Message, lookup: (author: string) => Bot | undefined, user?: string, excerpt?: string, task?: Task): QuotePreview {
  const own = message.author === 'user'
  const taskId = 'taskId' in message && message.taskId ? message.taskId
    : message.kind === 'dispatch_batch' ? message.items?.[0]?.taskId
      : message.kind === 'text' ? message.quota?.taskIds[0] : undefined
  let card = true
  let text = ''
  switch (message.kind) {
    case 'text':
      card = !!message.quota || !!message.retry
      text = message.quota ? '额度受限' : message.retry ? task?.title || '正在重试修复'
        : message.text || message.statusSummary || message.detail || (message.images?.length ? `图片 · ${message.images.length} 张` : '')
      break
    case 'event': card = false; text = message.text; break
    case 'dispatch': text = message.title; break
    case 'dispatch_batch': text = message.items?.length > 1 ? `${message.items[0].title} 等 ${message.items.length} 项` : message.items?.[0]?.title ?? ''; break
    case 'result':
      text = task?.kind === 'plan' ? task.title : message.commit ? commitCardTitle(message.commit.count) : message.headline
      break
    case 'decision': text = message.question; break
    case 'prototype': text = task?.title || `设计稿 v${message.version}`; break
    case 'investigation': text = message.title; break
  }
  const clipped = excerpt?.replace(/\s+/g, ' ').trim()
  return {
    id: message.id,
    author: authorName(message.author, lookup, user),
    bot: lookup(message.author),
    own,
    card: card && !clipped,
    taskId,
    at: Number.isFinite(message.at) ? message.at : undefined,
    summary: clipped || (card ? toPlainText(text) : firstCoreSentence(text)) || '消息',
    ...(clipped && { excerpt: true }),
  }
}

const JUST_NOW = 5 * 60_000

/** Right side of the head: task chip for cards, 刚刚 for your own fresh message, otherwise HH:mm. */
function quoteMeta(quote: QuotePreview, now: number) {
  if (quote.card) return undefined
  if (quote.at == null) return undefined
  if (quote.own && now - quote.at < JUST_NOW) return '刚刚'
  const d = new Date(quote.at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function QuoteHead({ quote, now, composer }: { quote: QuotePreview; now: number; composer?: boolean }) {
  const taskId = (composer || quote.card || quote.excerpt) && quote.taskId
  const meta = !taskId || quote.own ? quoteMeta(quote, now) : undefined
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs leading-4">
      <span className="grid size-4 shrink-0 place-items-center overflow-hidden rounded-full bg-background/75 text-muted-foreground" aria-hidden>
        {quote.bot ? <BotAvatar bot={quote.bot} role={quote.bot.role} size={16} /> : <UserRound className="size-3" />}
      </span>
      <span className="min-w-0 truncate font-semibold text-foreground">{quote.own ? '你（我）' : quote.author}</span>
      {meta && <span className="shrink-0 text-muted-foreground tabular-nums">· {meta}</span>}
      {taskId && <Pill tone="neutral" className="h-4 bg-background/80 px-1.5 font-mono text-[11px] leading-none text-foreground">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden />{taskId}
      </Pill>}
    </span>
  )
}

function quoteLabel(quote: QuotePreview) {
  return [quote.own ? '你（我）' : quote.author, quote.taskId, quote.summary].filter(Boolean).join('，')
}

/** Cadora Channels G03 / Mobile M07 回复上下文: 「回复 刻度 · T-201 · 原话」 in one grey row; phones wrap the text under it. */
export function ComposerQuote({ quote, onRemove }: { quote: QuotePreview; onRemove: () => void }) {
  const who = quote.own ? '你（我）' : quote.author.replace(/ Bot$/, '')
  return (
    <div data-testid="composer-quote" className="iris-reply-context">
      <MessageSquareReply aria-hidden />
      <div id="composer-quote" className="contents" aria-live="polite">
        <span className="sr-only">正在引用</span>
        <span className="iris-reply-context-who">回复{who}</span>
        {quote.taskId && <span className="inline-flex shrink-0 items-center gap-(--ui-space-6) tabular-nums">
          <span className="size-(--ui-space-6) rounded-full bg-(--ui-primary)" aria-hidden />{quote.taskId}
        </span>}
        <span className="iris-reply-context-text" title={quote.summary}>
          {quote.excerpt ? `「${quote.summary}」` : quote.summary}
        </span>
      </div>
      <Action variant="ghost" iconOnly className="iris-reply-context-close" aria-label="取消引用" title="取消引用（Esc）" onClick={onRemove}>
        <X aria-hidden />
      </Action>
    </div>
  )
}

export function SentQuote({ quote, onLocate }: { quote?: QuotePreview; onLocate: () => void }) {
  const now = useNow()
  const frame = 'flex w-full min-w-0 items-start gap-2 rounded-lg bg-background/70 px-2.5 py-1 text-start text-muted-foreground'
  if (!quote) {
    return <div className={cn(frame, 'items-center text-xs')}>
      <Quote className="size-3.5 shrink-0" aria-hidden />原消息不可用
    </div>
  }
  return (
    <button type="button" data-quote-block={quote.card ? 'card' : quote.excerpt ? 'excerpt' : 'text'} data-quote-depth="1"
      className={cn(frame, 'relative outline-none transition-colors hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50',
        'after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:min-h-full after:-translate-y-1/2')}
      aria-label={`定位原消息，${quoteLabel(quote)}`} title={quoteLabel(quote)} onClick={onLocate}>
      <Quote className={cn('mt-px size-3.5 shrink-0', quote.own ? 'text-muted-foreground' : quote.card || quote.excerpt ? 'text-primary-ink' : 'text-info')} aria-hidden />
      <span className="block min-w-0 flex-1">
        <QuoteHead quote={quote} now={now} />
        <span className={cn('mt-0.5 min-w-0 text-xs leading-4 [overflow-wrap:anywhere]',
          quote.card ? 'block truncate text-foreground' : 'line-clamp-2')}>
          {quote.excerpt ? `「${quote.summary}」` : quote.summary}
        </span>
      </span>
    </button>
  )
}

export function useQuoteNavigation(list: RefObject<HTMLOListElement | null>, releaseFollow: () => void, scrollParent: (element: HTMLElement | null) => HTMLElement) {
  const [highlightedQuote, setHighlightedQuote] = useState<{ id: string }>()
  const cancelJump = useRef<() => void>(undefined)
  useEffect(() => () => cancelJump.current?.(), [])

  function locateQuote(messageId: string) {
    const target = list.current?.querySelector<HTMLElement>(`[data-quote-source="${CSS.escape(messageId)}"]`)
    if (target) jumpTo(target, messageId)
  }

  /** Any rendered message, also one folded into status updates or a process bar: unfold, scroll, flash. */
  function locateMessage(messageId: string) {
    const id = CSS.escape(messageId)
    const root = list.current
    // The innermost match: a folded row shares its id with the summary row that holds it.
    const rows = root ? [...root.querySelectorAll<HTMLElement>(`[data-message-id="${id}"], [data-folded-message-id="${id}"]`)] : []
    const target = root?.querySelector<HTMLElement>(`[data-quote-source="${id}"]`) ?? rows[rows.length - 1]
    if (!target) return false
    jumpTo(target, messageId)
    return true
  }

  function jumpTo(target: HTMLElement, messageId: string) {
    cancelJump.current?.()
    setHighlightedQuote(undefined)
    releaseFollow()
    for (let ancestor = target.parentElement; ancestor && ancestor !== list.current; ancestor = ancestor.parentElement) {
      if (ancestor instanceof HTMLDetailsElement) ancestor.open = true
    }
    const scroller = scrollParent(list.current)
    const scrollEventTarget = scroller === document.scrollingElement ? document : scroller
    const rect = target.getBoundingClientRect()
    const top = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight,
      scroller.scrollTop + rect.top - scroller.getBoundingClientRect().top + (rect.height - scroller.clientHeight) / 2))
    const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let fallback: number | undefined
    let timer: number | undefined
    let frame: number | undefined
    function flash() {
      scrollEventTarget.removeEventListener('scrollend', flash)
      window.clearTimeout(fallback)
      setHighlightedQuote({ id: messageId })
      timer = window.setTimeout(() => setHighlightedQuote(undefined), 1200)
    }
    cancelJump.current = () => {
      scrollEventTarget.removeEventListener('scrollend', flash)
      window.clearTimeout(fallback)
      window.clearTimeout(timer)
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
    if (instant || Math.abs(top - scroller.scrollTop) < 1) {
      scroller.scrollTo({ top, behavior: 'instant' })
      frame = window.requestAnimationFrame(flash)
    } else {
      scrollEventTarget.addEventListener('scrollend', flash, { once: true })
      fallback = window.setTimeout(flash, 700)
      scroller.scrollTo({ top, behavior: 'smooth' })
    }
  }

  return { highlightedQuote: highlightedQuote?.id, locateQuote, locateMessage }
}

const SWIPE_TRIGGER = 48
const DESKTOP_QUOTE = '(min-width: 768px) and (hover: hover) and (pointer: fine)'

export function QuoteSource({ messageId, fit, highlighted, onQuote, onQuoteExcerpt, onCopy, onToTask, children }: {
  messageId: string
  fit?: boolean
  highlighted: boolean
  onQuote: (touch?: boolean) => void
  onQuoteExcerpt: (text: string) => void
  onCopy: () => void
  onToTask: () => void
  children: ReactNode
}) {
  const [drag, setDrag] = useState(0)
  const [selection, setSelection] = useState<{ text: string; x: number; y: number; below: boolean }>()
  const wrapper = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ pointerId: number; x: number; y: number; horizontal: boolean } | null>(null)
  const suppressClickUntil = useRef(0)

  useEffect(() => {
    if (!selection) return
    const cancel = () => setSelection(undefined)
    const check = () => {
      const current = window.getSelection()
      if (!current || current.isCollapsed || current.toString().trim() !== selection.text) cancel()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel()
    }
    document.addEventListener('selectionchange', check)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', cancel)
    return () => {
      document.removeEventListener('selectionchange', check)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', cancel)
    }
  }, [selection])

  function readSelection() {
    if (!window.matchMedia(DESKTOP_QUOTE).matches) return
    const current = window.getSelection()
    const box = wrapper.current
    const bounds = box?.closest('.quote-log')?.getBoundingClientRect()
    if (!current || current.isCollapsed || !box || !bounds || !current.rangeCount) return setSelection(undefined)
    const range = current.getRangeAt(0)
    if (!content.current?.contains(range.commonAncestorContainer) ||
        Array.from(content.current.querySelectorAll('[data-quote-block]')).some((quote) => range.intersectsNode(quote))) {
      return setSelection(undefined)
    }
    const text = current.toString().trim()
    if (!text) return setSelection(undefined)
    const rect = range.getBoundingClientRect()
    const outer = box.getBoundingClientRect()
    const x = Math.min(Math.max(rect.left + rect.width / 2, bounds.left + 82), bounds.right - 82)
    const viewportTop = box.closest('.quote-log')?.parentElement?.getBoundingClientRect().top ?? 0
    const below = rect.top < viewportTop + 40
    setSelection({ text, x: x - outer.left, y: (below ? rect.bottom + 6 : rect.top - 6) - outer.top, below })
  }

  function resetSwipe() {
    gesture.current = null
    setDrag(0)
  }

  function startSwipe(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.pointerType !== 'touch' || window.matchMedia(DESKTOP_QUOTE).matches) return
    suppressClickUntil.current = 0
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false }
  }

  function moveSwipe(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = Math.abs(event.clientY - start.y)
    if (!start.horizontal) {
      if (dx < -8 || (dy > 8 && dx < dy * 1.5)) return resetSwipe()
      if (dx < 8) return
      start.horizontal = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    setDrag(Math.min(64, Math.max(0, dx * 0.6)))
  }

  function endSwipe(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current
    if (!start || start.pointerId !== event.pointerId) return
    resetSwipe()
    const dx = event.clientX - start.x
    const dy = Math.abs(event.clientY - start.y)
    if (start.horizontal) suppressClickUntil.current = performance.now() + 400
    if (dx >= SWIPE_TRIGGER && dx >= dy * 1.5) onQuote(true)
  }

  const swipeReady = drag >= SWIPE_TRIGGER * 0.6

  return (
    <div ref={wrapper} data-quote-source={messageId} data-quote-highlighted={highlighted || undefined} data-quote-selection={!!selection || undefined}
      className={cn("quote-source relative min-w-0 max-w-full rounded-2xl", fit && "w-fit")}>
      {drag > 0 && (
        <span aria-hidden data-swipe-hint
          className={cn('pointer-events-none absolute top-1/2 left-0 grid size-7 -translate-y-1/2 place-items-center rounded-full transition-colors',
            swipeReady ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}
          style={{ opacity: Math.min(1, drag / (SWIPE_TRIGGER * 0.6)) }}>
          <Reply className="size-4" />
        </span>
      )}
      <div ref={content} data-quote-content className={cn('relative rounded-2xl [touch-action:pan-y_pinch-zoom] motion-safe:transition-transform',
          drag > 0 ? 'duration-0' : 'duration-200', highlighted && 'quote-flash')}
        style={drag > 0 ? { transform: `translateX(${drag}px)` } : undefined}
        onPointerDown={startSwipe} onPointerMove={moveSwipe} onPointerUp={endSwipe}
        onPointerCancel={(event) => {
          if (gesture.current?.pointerId === event.pointerId) resetSwipe()
        }}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget && gesture.current?.pointerId === event.pointerId) resetSwipe()
        }}
        onMouseUp={() => window.requestAnimationFrame(readSelection)}
        onClickCapture={(event) => {
          if (suppressClickUntil.current > performance.now()) {
            event.preventDefault()
            event.stopPropagation()
            suppressClickUntil.current = 0
          }
        }}>
        {children}
      </div>
      <div data-quote-toolbar role="group" aria-label="消息操作" className="quote-toolbar items-center gap-0.5 text-muted-foreground">
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label="引用" title="引用" onClick={() => onQuote()}>
          <Reply className="size-4" aria-hidden />
        </Button>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label="复制" title="复制" onClick={onCopy}>
          <Copy className="size-4" aria-hidden />
        </Button>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label="转任务" title="转任务" onClick={onToTask}>
          <ListPlus className="size-4" aria-hidden />
        </Button>
      </div>
      {selection && (
        <div className={cn('quote-selection absolute z-[3] -translate-x-1/2 rounded-(--ui-radius-control) border bg-popover shadow-sm', !selection.below && '-translate-y-full')}
          style={{ left: selection.x, top: selection.y }}>
          <Button type="button" variant="ghost" size="sm"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              window.getSelection()?.removeAllRanges()
              setSelection(undefined)
              onQuoteExcerpt(selection.text)
            }}>
            <Quote className="size-3.5" aria-hidden />引用选中片段
          </Button>
        </div>
      )}
    </div>
  )
}
