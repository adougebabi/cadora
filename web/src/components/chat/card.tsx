import { Markdown } from './markdown'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ChevronRight } from 'lucide-react'

export const chatCardMaxWidth = 'max-w-[68rem]'

/**
 * Chat cards (ui-spec C-20): one hairline frame (`rounded-2xl` 18px, same as bubbles), a text area with no rounded
 * children, and a 6px inset area whose children are `rounded-lg` (18 − 6 − 1 ≈ 10px, U-05). No hover on the frame.
 */
export function ChatCard({
  children,
  className,
  busy,
  bubble,
  ...props
}: {
  children: ReactNode
  className?: string
  busy?: boolean
  bubble?: boolean
  'data-decision-card'?: string
  'data-draft-highlighted'?: true
}) {
  const Frame = bubble ? 'div' : 'article'
  return (
    <Frame {...props} data-slot={bubble ? 'message-bubble' : undefined} aria-busy={busy || undefined} className={cn('min-w-0 overflow-hidden rounded-2xl border bg-card', bubble ? 'w-fit max-w-full' : '@container w-full', className)}>
      {children}
    </Frame>
  )
}

/** Text area: meta line → title → body, fixed three levels (U-14). */
export function ChatCardText({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 flex-col gap-2 lg:gap-1.5 px-4 pt-3.5 pb-3 last:pb-3.5', className)}>{children}</div>
}

/** Meta line: task id, status pill, secondary note. */
export function ChatCardMeta({ children }: { children: ReactNode }) {
  return <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">{children}</div>
}

export function ChatCardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[15px] leading-snug font-medium [overflow-wrap:anywhere] max-lg:text-pretty', className)}>{children}</p>
}

/**
 * Card body (C-20). Shown in full with no line clamp and no fold toggle (T-364); `detail` follows the text.
 */
export function ChatCardBody({ children, className, detail }: {
  children?: ReactNode
  className?: string
  detail?: string
}) {
  return (
    <div className="flex min-w-0 flex-col items-start">
      <div className={cn('w-full text-[13px] leading-relaxed text-pretty text-muted-foreground [overflow-wrap:anywhere]', className)}>
        {children}
        {detail && <Markdown text={detail} />}
      </div>
    </div>
  )
}

/** 6px inset area for rows, evidence, options and actions; children use `rounded-lg` (U-05). */
export function ChatCardInset({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 flex-col gap-2 px-1.5 pb-1.5 lg:gap-1.5', className)}>{children}</div>
}

/** Shared look of a full-width clickable row inside the inset area (≥ 44px, hover / active / focus, U-39, U-71). */
export const cardRowClass =
  'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2 text-start text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent'

/** Action row: right-aligned, light → heavy (A-01); buttons share the row on narrow cards. */
export function ChatCardActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-1.5 *:flex-1 @sm:*:flex-none">{children}</div>
}

/**
 * Task id link; small text, 44×44 transparent hit area (U-39). Its box is fixed to one line of its own text (h-lh, no grow /
 * shrink) and `data-task-ref` opts it out of the global touch min-height, so a flex parent can never stretch it.
 */
export function TaskRef({ id, title, own, onClick }: { id: string; title?: string; own?: boolean; onClick?: (id: string) => void }) {
  return (
    <button
      type="button"
      title={title}
      data-task-ref
      onClick={() => onClick?.(id)}
      className={cn('relative inline-flex h-lh flex-none items-center rounded-sm font-mono text-xs underline-offset-2 outline-none after:absolute after:top-1/2 after:left-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50', own ? 'underline' : 'text-muted-foreground hover:text-foreground')}
    >
      {id}
    </button>
  )
}

/**
 * Card head "T-xxx + title" (T-399), phone and tablet only (< lg). The chip sits in a box exactly one title line tall
 * (`h-lh` in the title's own font), so it stays centred on the first line however the title wraps, and the title wraps
 * beside it at the normal card-title line height instead of dropping under it; `text-pretty` keeps a lone character off
 * the last line. From `lg` up both wrappers are `display: contents`, so the chip and the title are plain children of the
 * meta row again, exactly as before (PC unchanged).
 */
export function TaskCardHead({ chip, children, className, row, line = 'h-lh text-[15px] leading-snug', title = 'font-semibold text-foreground', plain }: {
  chip: ReactNode
  children: ReactNode
  className?: string
  /** Inside a clickable list row (dispatch card): spans only, font and gap come from the row, title stays one line on PC. */
  row?: { gap: string; title: string }
  /** Height of the title's first line, which the chip box matches so the chip stays centred on it. */
  line?: string
  /** Extra classes for the ChatCardTitle. */
  title?: string
  /** Title is already its own element (e.g. a wrapping pill); render it as is instead of in a ChatCardTitle. */
  plain?: boolean
}) {
  if (row) {
    return (
      <span data-slot="task-card-head" className={cn('flex min-w-0 flex-1 items-start lg:contents', row.gap, className)}>
        <span className={cn('flex h-lh flex-none items-center lg:contents', row.gap)}>{chip}</span>
        <span className={cn('min-w-0 flex-1 max-lg:text-pretty lg:truncate', row.title)}>{children}</span>
      </span>
    )
  }
  return (
    <div data-slot="task-card-head" className={cn('flex min-w-0 items-start gap-2 lg:contents', className)}>
      {chip && <span className={cn('flex flex-none items-center gap-2 lg:contents', line)}>{chip}</span>}
      {plain
        ? <div className="min-w-0 lg:contents">{children}</div>
        : <ChatCardTitle className={cn('max-lg:min-w-0', title)}>{children}</ChatCardTitle>}
    </div>
  )
}

/**
 * Boxed task id chip at the start of a card header (T-xxx with a status dot). Sized by its content only:
 * `h-fit w-fit flex-none` keeps it a one-line chip whatever the parent's align-items / direction.
 */
export function TaskRefChip({ dot, className, children }: { dot: string; className?: string; children: ReactNode }) {
  return (
    <span data-slot="task-ref-chip" className={cn('inline-flex h-fit w-fit flex-none items-center gap-1 rounded-md border px-1.5 py-0.5 font-medium', className)}>
      <span className={cn('size-2 shrink-0 rounded-full', dot)} />
      {children}
    </span>
  )
}

/** Report cards can link to the source task or to a follow-up with its title. */
export function ReportTaskRef({ id, title, label, onClick }: {
  id: string
  title?: string
  label?: string
  onClick: (id: string) => void
}) {
  return (
    <button
      type="button"
      data-task-ref
      title={title}
      onClick={() => onClick(id)}
      className="relative inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full border bg-card px-2 py-0.5 text-start text-xs font-medium text-foreground after:absolute after:inset-x-0 after:top-1/2 after:min-h-11 after:min-w-11 after:-translate-y-1/2 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
      <span className="shrink-0 tabular-nums">{id}</span>
      {label && <><span className="min-w-0 [overflow-wrap:anywhere]">{label}</span><ChevronRight className="size-3 shrink-0" aria-hidden /></>}
    </button>
  )
}
