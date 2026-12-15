import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { ArrowUpRight, Reply, X } from 'lucide-react'
import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import { toPlainText } from '@/lib/markdown'
import type { Bot, Message } from '@/lib/types'
import { cn } from '@/lib/utils'

interface QuotePreview {
  id: string
  author: string
  summary: string
}

interface QuoteDrafts {
  byConversation: Partial<Record<string, QuotePreview>>
  select: (conversationId: string, quote?: QuotePreview) => void
}

export const useQuoteDrafts = create<QuoteDrafts>((set) => ({
  byConversation: {},
  select: (conversationId, quote) => set(({ byConversation }) => {
    if (quote) return { byConversation: { ...byConversation, [conversationId]: quote } }
    const next = { ...byConversation }
    delete next[conversationId]
    return { byConversation: next }
  }),
}))

export function canQuote(message: Message) {
  return Boolean(message.id && message.author && message.conversationId) &&
    message.kind !== 'progress' &&
    (message.kind !== 'text' || (typeof message.text === 'string' && !message.localStatus && !message.streaming)) &&
    (message.kind !== 'event' || typeof message.text === 'string')
}

export function quotePreview(message: Message, lookup: (author: string) => Bot | undefined, user?: string): QuotePreview {
  const author = lookup(message.author)?.name ?? (
    message.author === 'user' ? user || '用户'
      : message.author === 'system' ? '系统'
        : message.author === 'inbox' ? '收件箱'
          : message.author === 'pm' ? 'PM Bot' : message.author.replace(/^bot:/, '')
  )
  let text = ''
  switch (message.kind) {
    case 'text':
      text = message.statusSummary || message.text || message.detail || (message.images?.length ? `图片 · ${message.images.length} 张` : '')
      break
    case 'event': text = message.text; break
    case 'dispatch': text = message.title; break
    case 'dispatch_batch': text = message.items?.map((item) => item.title).join('、'); break
    case 'result': text = message.headline; break
    case 'decision': text = message.question; break
    case 'prototype': text = message.note || message.taskId; break
    case 'investigation': text = message.title; break
  }
  return { id: message.id, author, summary: toPlainText(text || '') || '消息' }
}

function QuoteText({ quote }: { quote: QuotePreview }) {
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2 text-start text-xs leading-5 sm:text-sm">
      <span className="max-w-[40%] shrink-0 truncate font-semibold text-foreground">{quote.author}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{quote.summary}</span>
    </span>
  )
}

export function ComposerQuote({ quote, onRemove }: { quote: QuotePreview; onRemove: () => void }) {
  return (
    <div className="mx-1.5 mb-1.5 mt-1.5 flex min-w-0 items-center gap-2 rounded-xl bg-muted ps-2.5 min-[769px]:mx-0 min-[769px]:mt-0">
      <Reply className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div id="composer-quote" className="flex min-w-0 flex-1" aria-live="polite">
        <span className="sr-only">正在引用</span>
        <QuoteText quote={quote} />
      </div>
      <Button type="button" variant="ghost" size="icon" className="me-0.5 text-muted-foreground [@media(pointer:coarse)]:size-11" aria-label="取消引用" title="取消引用" onClick={onRemove}>
        <X aria-hidden />
      </Button>
    </div>
  )
}

export function SentQuote({ quote, onLocate }: { quote?: QuotePreview; onLocate: () => void }) {
  const className = 'mb-1 flex w-fit min-w-0 max-w-full items-center gap-2 rounded-lg bg-muted px-2.5 text-muted-foreground'
  if (!quote) {
    return (
      <div className={cn(className, 'min-h-8 text-xs sm:text-sm')}>
        <Reply className="size-3.5 shrink-0" aria-hidden />
        <span>原消息不可用</span>
      </div>
    )
  }
  return (
    <Button type="button" variant="ghost" className={cn(className, 'h-auto min-h-8 justify-start hover:bg-accent [@media(pointer:coarse)]:min-h-11')}
      aria-label={`定位原消息，${quote.author}：${quote.summary}`} title={`${quote.author}：${quote.summary}`} onClick={onLocate}>
      <Reply className="size-3.5 shrink-0" aria-hidden />
      <QuoteText quote={quote} />
      <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
    </Button>
  )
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
    target.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'center',
      inline: 'nearest',
    })
    setHighlightedQuote(messageId)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setHighlightedQuote(undefined), 1200)
  }

  return { highlightedQuote, locateQuote }
}

export function QuoteSource({ messageId, own, highlighted, onQuote, children }: {
  messageId: string
  own: boolean
  highlighted: boolean
  onQuote: () => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ pointerId: number; x: number; y: number; timer: number; canSwipe: boolean } | null>(null)
  const held = useRef(false)
  const cancelPress = () => {
    if (gesture.current) window.clearTimeout(gesture.current.timer)
    gesture.current = null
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
  }

  function endPress(event: PointerEvent<HTMLDivElement>) {
    const press = gesture.current
    if (!press || press.pointerId !== event.pointerId) return
    cancelPress()
    const dx = event.clientX - press.x
    const dy = Math.abs(event.clientY - press.y)
    if (!press.canSwipe || held.current || dx < 48 || dx < dy * 1.5) return
    held.current = true
    setOpen(false)
    onQuote()
  }

  return (
    <div ref={wrapper} data-quote-source={messageId} data-quote-highlighted={highlighted || undefined}
      className={cn('group/quote relative rounded-xl [touch-action:pan-y_pinch-zoom] motion-safe:transition-colors', highlighted && 'bg-primary/10 ring-2 ring-primary/40')}
      onPointerDown={startPress}
      onPointerMove={movePress}
      onPointerUp={endPress}
      onPointerCancel={(event) => {
        if (gesture.current?.pointerId === event.pointerId) cancelPress()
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
      {children}
      <Button type="button" variant="outline" data-quote-control
        className={cn('bg-popover text-xs [@media(pointer:coarse)]:h-11',
          open
            ? 'ms-auto mt-1 flex h-11 w-fit'
            : cn('absolute top-0 z-[1] pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:hover)]:group-hover/quote:pointer-events-auto [@media(hover:hover)]:group-hover/quote:opacity-100', own ? 'start-0' : 'end-0'))}
        onClick={() => {
          setOpen(false)
          onQuote()
        }}>
        <Reply className="size-4" data-icon="inline-start" aria-hidden />
        引用
      </Button>
    </div>
  )
}
