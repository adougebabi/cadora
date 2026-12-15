import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { Copy, ListPlus, Reply, TextQuote, X } from 'lucide-react'
import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import { toPlainText } from '@/lib/markdown'
import type { Bot, Message } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * What a quote block shows (I-209). Only the directly quoted message is kept: its own quote block is never
 * carried over, so quotes never nest.
 */
export interface QuotePreview {
  id: string
  author: string
  own: boolean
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

export const useQuoteDrafts = create<QuoteDrafts>((set) => ({
  byConversation: {},
  sentExcerpts: {},
  select: (conversationId, quote) => set(({ byConversation }) => {
    if (quote) return { byConversation: { ...byConversation, [conversationId]: quote } }
    const next = { ...byConversation }
    delete next[conversationId]
    return { byConversation: next }
  }),
  rememberExcerpt: (key, excerpt) => set(({ sentExcerpts }) => ({ sentExcerpts: { ...sentExcerpts, [key]: excerpt } })),
}))

export const excerptKey = (conversationId: string, replyTo: string, text: string) => `${conversationId}|${replyTo}|${text.trim()}`

export function canQuote(message: Message) {
  return Boolean(message.id && message.author && message.conversationId) &&
    message.kind !== 'progress' &&
    (message.kind !== 'text' || (typeof message.text === 'string' && !message.localStatus && !message.streaming)) &&
    (message.kind !== 'event' || typeof message.text === 'string')
}

/** Drop markdown quote lines so a quoted message's own quote never leaks into the new block (no nesting). */
function withoutQuoteLines(text: string) {
  return text.split('\n').filter((line) => !/^\s*>/.test(line)).join('\n')
}

/** First non-empty line, cut at the first sentence end when that sentence is long enough to stand alone. */
export function firstCoreSentence(text: string) {
  const plain = toPlainText(withoutQuoteLines(text))
  const line = plain.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  const end = line.search(/[。！？!?；;]/)
  return end >= 8 ? line.slice(0, end + 1) : line
}

/** Plain text of the whole message, for 复制 and 转任务. */
export function messagePlainText(message: Message) {
  switch (message.kind) {
    case 'text': return toPlainText(message.text || '') + (message.detail ? '\n' + toPlainText(message.detail) : '')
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

export function quotePreview(message: Message, lookup: (author: string) => Bot | undefined, user?: string, excerpt?: string): QuotePreview {
  const own = message.author === 'user'
  const taskId = 'taskId' in message && message.taskId ? message.taskId
    : message.kind === 'dispatch_batch' ? message.items?.[0]?.taskId : undefined
  let card = true
  let text = ''
  switch (message.kind) {
    case 'text':
      card = !!message.quota
      text = message.statusSummary || message.text || message.detail || (message.images?.length ? `图片 · ${message.images.length} 张` : '')
      break
    case 'event': card = false; text = message.text; break
    case 'dispatch': text = message.title; break
    case 'dispatch_batch': text = message.items?.length > 1 ? `${message.items[0].title} 等 ${message.items.length} 项` : message.items?.[0]?.title ?? ''; break
    case 'result': text = message.headline; break
    case 'decision': text = message.question; break
    case 'prototype': text = message.note || `设计稿 v${message.version}`; break
    case 'investigation': text = message.title; break
  }
  const clipped = excerpt?.replace(/\s+/g, ' ').trim()
  return {
    id: message.id,
    author: authorName(message.author, lookup, user),
    own,
    card: card && !clipped,
    taskId: card && !clipped ? taskId : undefined,
    at: Number.isFinite(message.at) ? message.at : undefined,
    summary: clipped || firstCoreSentence(text || '') || '消息',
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

function QuoteChip({ id }: { id: string }) {
  return <span className="inline-flex h-4 shrink-0 items-center rounded bg-background/80 px-1 font-mono text-[11px] leading-none text-foreground">{id}</span>
}

/** Speaker line: 发言人 · T-60 / 发言人 · 14:20 / 你（我） · 刚刚 */
function QuoteHead({ quote, now }: { quote: QuotePreview; now: number }) {
  const meta = quoteMeta(quote, now)
  return (
    <span className="flex h-[18px] min-w-0 items-center gap-1 text-xs leading-[18px]">
      <span className="min-w-0 truncate font-semibold text-foreground">{quote.own ? '你（我）' : quote.author}</span>
      {(quote.taskId || meta) && <span className="shrink-0 text-muted-foreground" aria-hidden>·</span>}
      {quote.taskId ? <QuoteChip id={quote.taskId} /> : meta && <span className="shrink-0 text-muted-foreground tabular-nums">{meta}</span>}
    </span>
  )
}

function QuoteBody({ quote, className }: { quote: QuotePreview; className?: string }) {
  const text = quote.excerpt ? `「${quote.summary}」` : quote.summary
  return (
    <span className={cn('block min-w-0 text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]',
      quote.card ? 'truncate' : 'line-clamp-2', className)}>{text}</span>
  )
}

export function quoteLabel(quote: QuotePreview) {
  return [quote.own ? '你（我）' : quote.author, quote.taskId, quote.summary].filter(Boolean).join('，')
}

export function ComposerQuote({ quote, onRemove }: { quote: QuotePreview; onRemove: () => void }) {
  const now = useNow()
  return (
    <div data-testid="composer-quote" className="mx-1.5 mb-1.5 mt-1.5 flex min-w-0 items-center gap-2 rounded-xl bg-muted py-1.5 ps-2.5 min-[769px]:mx-0 min-[769px]:mt-0">
      <Reply className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div id="composer-quote" className="min-w-0 flex-1" aria-live="polite">
        <span className="sr-only">正在引用</span>
        <QuoteHead quote={quote} now={now} />
        <span className="block min-w-0 truncate text-xs leading-[18px] text-muted-foreground">「{quote.summary}」</span>
      </div>
      <Button type="button" variant="ghost" size="icon" className="me-0.5 text-muted-foreground [@media(pointer:coarse)]:size-11" aria-label="取消引用" title="取消引用（Esc）" onClick={onRemove}>
        <X aria-hidden />
      </Button>
    </div>
  )
}

/** Quote block above a sent bubble. One level only; tap to jump back to the source. */
export function SentQuote({ quote, own, onLocate }: { quote?: QuotePreview; own?: boolean; onLocate: () => void }) {
  const now = useNow()
  const className = 'mb-1 flex w-fit min-w-0 max-w-full gap-1.5 rounded-xl bg-muted px-2.5 py-[3px] text-start text-muted-foreground'
  if (!quote) {
    return (
      <div className={cn(className, 'min-h-8 items-center text-xs')}>
        <Reply className="size-3.5 shrink-0" aria-hidden />
        <span>原消息不可用</span>
      </div>
    )
  }
  return (
    <button type="button" data-quote-block={quote.card ? 'card' : quote.excerpt ? 'excerpt' : 'text'} data-quote-depth="1"
      className={cn(className, own ? 'mb-0 ms-auto' : '', 'items-start outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50',
        quote.card && 'max-h-[42px]',
        // Touch keeps a 44px hit area without growing the block past 42px.
        'relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:min-h-full after:-translate-y-1/2')}
      aria-label={`定位原消息，${quoteLabel(quote)}`} title={`${quote.own ? '你（我）' : quote.author}：${quote.summary}`} onClick={onLocate}>
      <Reply className="mt-[2px] size-3.5 shrink-0" aria-hidden />
      <span className="block min-w-0 overflow-hidden">
        <QuoteHead quote={quote} now={now} />
        <QuoteBody quote={quote} />
      </span>
    </button>
  )
}

/** Wait for the smooth scroll to settle, then flash; already-visible targets flash right away. */
function afterScroll(done: () => void) {
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    window.removeEventListener('scrollend', finish, true)
    window.clearTimeout(fallback)
    done()
  }
  window.addEventListener('scrollend', finish, true)
  const fallback = window.setTimeout(finish, 700)
}

export function useQuoteNavigation(list: RefObject<HTMLOListElement | null>, releaseFollow: () => void) {
  const [highlightedQuote, setHighlightedQuote] = useState<string>()
  const timer = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function locateQuote(messageId: string) {
    const target = list.current?.querySelector<HTMLElement>(`[data-quote-source="${CSS.escape(messageId)}"]`)
    if (!target) return
    releaseFollow()
    for (let ancestor = target.parentElement; ancestor && ancestor !== list.current; ancestor = ancestor.parentElement) {
      if (ancestor instanceof HTMLDetailsElement) ancestor.open = true
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const rect = target.getBoundingClientRect()
    const visible = rect.top >= 0 && rect.bottom <= window.innerHeight
    setHighlightedQuote(undefined)
    window.clearTimeout(timer.current)
    target.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'center', inline: 'nearest' })
    const flash = () => {
      setHighlightedQuote(messageId)
      timer.current = window.setTimeout(() => setHighlightedQuote(undefined), 1200)
    }
    if (reduce || visible) requestAnimationFrame(flash)
    else afterScroll(flash)
  }

  return { highlightedQuote, locateQuote }
}

const SWIPE_TRIGGER = 48
const SWIPE_MAX = 72

export function QuoteSource({ messageId, own, highlighted, onQuote, onQuoteExcerpt, onCopy, onToTask, children }: {
  messageId: string
  own: boolean
  highlighted: boolean
  onQuote: () => void
  onQuoteExcerpt: (text: string) => void
  onCopy: () => void
  onToTask: () => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [drag, setDrag] = useState(0)
  const [selection, setSelection] = useState<{ text: string; x: number; y: number }>()
  const wrapper = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ pointerId: number; x: number; y: number; timer: number; canSwipe: boolean } | null>(null)
  const held = useRef(false)
  const cancelPress = () => {
    if (gesture.current) window.clearTimeout(gesture.current.timer)
    gesture.current = null
    setDrag(0)
  }
  useEffect(() => () => window.clearTimeout(gesture.current?.timer), [])
  useEffect(() => {
    if (!open) return
    const dismiss = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  // The 引用选中片段 entry follows the selection and goes away once it collapses or leaves this message.
  useEffect(() => {
    if (!selection) return
    const check = () => {
      const current = window.getSelection()
      if (!current || current.isCollapsed || !wrapper.current?.contains(current.anchorNode)) setSelection(undefined)
    }
    document.addEventListener('selectionchange', check)
    return () => document.removeEventListener('selectionchange', check)
  }, [selection])

  function readSelection() {
    const current = window.getSelection()
    const box = wrapper.current
    if (!current || current.isCollapsed || !box || current.rangeCount === 0) return setSelection(undefined)
    const range = current.getRangeAt(0)
    if (!box.contains(range.commonAncestorContainer)) return setSelection(undefined)
    const text = current.toString().replace(/\s+/g, ' ').trim()
    if (!text) return setSelection(undefined)
    const rect = range.getBoundingClientRect()
    const outer = box.getBoundingClientRect()
    const x = Math.min(Math.max(rect.left + rect.width / 2 - outer.left, 64), Math.max(outer.width - 64, 64))
    setSelection({ text, x, y: rect.bottom - outer.top + 6 })
  }

  function startPress(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return
    held.current = false
    if (event.pointerType === 'mouse' ||
        (event.target instanceof Element && event.target.closest('[data-quote-control]'))) return
    cancelPress()
    gesture.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      canSwipe: event.pointerType === 'touch',
      timer: window.setTimeout(() => {
        held.current = true
        setDrag(0)
        setOpen(true)
      }, 420),
    }
  }

  function movePress(event: PointerEvent<HTMLDivElement>) {
    const press = gesture.current
    if (!press || press.pointerId !== event.pointerId) return
    const dx = event.clientX - press.x
    const dy = Math.abs(event.clientY - press.y)
    if (Math.hypot(dx, dy) > 10) window.clearTimeout(press.timer)
    if (dx < -10 || (dy > 12 && dy > dx)) press.canSwipe = false
    // The bubble follows the finger with resistance and reveals the reply icon behind it.
    setDrag(press.canSwipe && !held.current && dx > 0 ? Math.min(SWIPE_MAX, dx * 0.6) : 0)
  }

  function endPress(event: PointerEvent<HTMLDivElement>) {
    const press = gesture.current
    if (!press || press.pointerId !== event.pointerId) return
    cancelPress()
    const dx = event.clientX - press.x
    const dy = Math.abs(event.clientY - press.y)
    if (!press.canSwipe || held.current || dx < SWIPE_TRIGGER || dx < dy * 1.5) return
    held.current = true
    setOpen(false)
    navigator.vibrate?.(8)
    onQuote()
  }

  const toolbarButton = 'h-7 gap-1 px-2 text-xs [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:px-3'
  const actions = (close: () => void) => (
    <>
      <Button type="button" variant="ghost" className={toolbarButton} onClick={() => { close(); onQuote() }}>
        <Reply className="size-3.5" aria-hidden />引用
      </Button>
      <Button type="button" variant="ghost" className={toolbarButton} onClick={() => { close(); onCopy() }}>
        <Copy className="size-3.5" aria-hidden />复制
      </Button>
      <Button type="button" variant="ghost" className={toolbarButton} onClick={() => { close(); onToTask() }}>
        <ListPlus className="size-3.5" aria-hidden />转任务
      </Button>
    </>
  )
  const swipeReady = drag >= SWIPE_TRIGGER * 0.6

  return (
    <div ref={wrapper} data-quote-source={messageId} data-quote-highlighted={highlighted || undefined}
      className={cn('group/quote relative rounded-xl [touch-action:pan-y_pinch-zoom]', highlighted && 'quote-flash', drag > 0 && '[overflow-x:clip]')}
      onPointerDown={startPress}
      onPointerMove={movePress}
      onPointerUp={endPress}
      onPointerCancel={(event) => {
        if (gesture.current?.pointerId === event.pointerId) cancelPress()
      }}
      onMouseUp={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-quote-control]')) return
        window.setTimeout(readSelection, 0)
      }}
      onContextMenu={(event) => {
        if (gesture.current || held.current) event.preventDefault()
      }}
      onClickCapture={(event) => {
        if (held.current && !(event.target instanceof Element && event.target.closest('[data-quote-control]'))) {
          event.preventDefault()
          event.stopPropagation()
          held.current = false
        }
      }}>
      {drag > 0 && (
        <span aria-hidden data-swipe-hint
          className={cn('pointer-events-none absolute start-0 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full transition-colors',
            swipeReady ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}
          style={{ opacity: Math.min(1, drag / (SWIPE_TRIGGER * 0.6)), transform: `translate(${Math.max(0, drag - 40)}px, -50%) scale(${swipeReady ? 1 : 0.85})` }}>
          <Reply className="size-4" />
        </span>
      )}
      <div className={cn('rounded-xl motion-safe:transition-transform', drag > 0 ? 'duration-0' : 'duration-200')}
        style={drag > 0 ? { transform: `translateX(${drag}px)` } : undefined}>
        {children}
      </div>
      {open ? (
        <div data-quote-control role="toolbar" aria-label="消息操作"
          className={cn('mt-1 flex w-fit items-center gap-0.5 rounded-xl border bg-popover p-0.5 shadow-sm', own ? 'ms-auto' : 'ms-[42px]')}>
          {actions(() => setOpen(false))}
        </div>
      ) : (
        <div data-quote-control role="toolbar" aria-label="消息操作"
          className={cn('absolute -top-3 z-[2] flex items-center gap-0.5 rounded-lg border bg-popover p-0.5 shadow-sm',
            'pointer-events-none opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100',
            '[@media(hover:hover)]:group-hover/quote:pointer-events-auto [@media(hover:hover)]:group-hover/quote:opacity-100',
            selection && '!pointer-events-none !opacity-0',
            own ? 'start-0' : 'end-0')}>
          {actions(() => undefined)}
        </div>
      )}
      {selection && (
        <div data-quote-control className="absolute z-[3] -translate-x-1/2" style={{ left: selection.x, top: selection.y }}>
          <Button type="button" variant="outline" className="h-8 gap-1 rounded-lg bg-popover px-2.5 text-xs shadow-sm"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const text = selection.text
              setSelection(undefined)
              window.getSelection()?.removeAllRanges()
              onQuoteExcerpt(text)
            }}>
            <TextQuote className="size-3.5" aria-hidden />引用选中片段
          </Button>
        </div>
      )}
    </div>
  )
}

