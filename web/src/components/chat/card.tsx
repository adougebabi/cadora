import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Chat cards (ui-spec C-20): one hairline frame (`rounded-2xl` 18px, same as bubbles), a text area with no rounded
 * children, and a 6px inset area whose children are `rounded-lg` (18 − 6 − 1 ≈ 10px, U-05). No hover on the frame.
 */
export function ChatCard({ children, className, busy }: { children: ReactNode; className?: string; busy?: boolean }) {
  return (
    <article aria-busy={busy || undefined} className={cn('@container w-full min-w-0 overflow-hidden rounded-2xl border bg-card', className)}>
      {children}
    </article>
  )
}

/** Text area: meta line → title → body, fixed three levels (U-14). */
export function ChatCardText({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 flex-col gap-1.5 px-4 pt-3.5 pb-3 last:pb-3.5', className)}>{children}</div>
}

/** Meta line: task id, status pill, secondary note. */
export function ChatCardMeta({ children }: { children: ReactNode }) {
  return <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">{children}</div>
}

export function ChatCardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[15px] leading-snug font-medium [overflow-wrap:anywhere]', className)}>{children}</p>
}

/**
 * Card body that folds to a 3-line summary when long (C-20); the toggle only shows when the text actually overflows.
 */
export function ChatCardBody({ children, className, lines = 3 }: { children: ReactNode; className?: string; lines?: 3 | 4 }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const check = () => setLong(el.scrollHeight - el.clientHeight > 1)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open])
  return (
    <div className="flex min-w-0 flex-col items-start">
      <div
        ref={ref}
        className={cn(
          'w-full text-[13px] leading-relaxed text-pretty text-muted-foreground [overflow-wrap:anywhere]',
          !open && (lines === 3 ? 'line-clamp-3' : 'line-clamp-4'),
          className,
        )}
      >
        {children}
      </div>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="-my-1.5 inline-flex min-h-11 items-center gap-1 rounded-md text-[13px] font-medium text-foreground outline-none select-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {open ? t('chat.cardCollapse') : t('chat.cardExpand')}
          <ChevronDown className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
        </button>
      )}
    </div>
  )
}

/** 6px inset area for rows, evidence, options and actions; children use `rounded-lg` (U-05). */
export function ChatCardInset({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 flex-col gap-1.5 px-1.5 pb-1.5', className)}>{children}</div>
}

/** Shared look of a full-width clickable row inside the inset area (≥ 44px, hover / active / focus, U-39, U-71). */
export const cardRowClass =
  'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2 text-start text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent'

/** Action row: right-aligned, light → heavy (A-01); buttons share the row on narrow cards. */
export function ChatCardActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-1.5 *:flex-1 @sm:*:flex-none">{children}</div>
}

/** Task id link; small text, 44×44 transparent hit area (U-39). */
export function TaskRef({ id, onClick }: { id: string; onClick?: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onClick?.(id)}
      className="relative inline-flex shrink-0 items-center rounded-sm font-mono text-xs text-muted-foreground underline-offset-2 outline-none after:absolute after:top-1/2 after:left-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2 hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {id}
    </button>
  )
}
