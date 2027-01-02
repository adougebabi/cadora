import { ActionRow, Card, Inset, Text } from '@/components/patterns'
import { Pill, TimeAgo } from '@/components/common'
import { Markdown } from './markdown'
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { displayState } from '@/lib/queue'
import type { Task } from '@/lib/types'
import { useFreshReferences } from './references'
import './card.css'

export const chatCardMaxWidth = 'max-w-[68rem]'

/** True inside the project group chat column; the group-only width/layout rules key off it so PM chat renders unchanged. */
export const GroupChatLayout = createContext(false)
export const useGroupChatLayout = () => useContext(GroupChatLayout)

export function ChatCard({
  children,
  className,
  busy,
  bubble,
  compact,
  render,
  surface,
  ...props
}: {
  children: ReactNode
  className?: string
  busy?: boolean
  bubble?: boolean
  compact?: boolean
  render?: ComponentProps<typeof Card>['render']
  /** Display type: 'card' (default, the framed content card) or 'open' (a work report laid out in the flow, no frame). */
  surface?: 'card' | 'open'
  'data-core-card'?: 'anomaly' | 'acceptance'
  'data-slot'?: string
  'data-decision-card'?: string
  'data-draft-highlighted'?: true
}) {
  if (bubble) {
    return (
      <div {...props} data-slot="message-bubble" aria-busy={busy || undefined} className={cn('min-w-0 overflow-hidden rounded-2xl border bg-card w-fit max-w-full', className)}>
        {children}
      </div>
    )
  }
  return <Card {...props} data-surface={surface} render={render} aria-busy={busy || undefined} className={cn('@container', compact && 'chat-card-compact', className)}>{children}</Card>
}

export function ChatStatusHead({ avatar, name, at, label, icon, tone }: {
  avatar: ReactNode
  name: string
  at: number
  label: string
  icon: LucideIcon
  tone: 'success' | 'destructive'
}) {
  const group = useGroupChatLayout()
  if (!group) return (
    <header className="flex min-w-0 flex-wrap items-center gap-x-(--ui-space-8) gap-y-(--ui-space-4)">
      {avatar && <span className="shrink-0">{avatar}</span>}
      <span className="min-w-0 truncate font-semibold text-foreground" title={name}>{name}</span>
      <Pill tone={tone} icon={icon}>{label}</Pill>
      {Number.isFinite(at) && <span className="ms-auto whitespace-nowrap text-(length:--ui-text-3)"><TimeAgo at={at} /></span>}
    </header>
  )
  // Cadora Iris: one eyebrow line — who, what happened, when.
  return (
    <header>
      <ChatCardEyebrow icon={icon} tone={tone === 'success' ? 'primary' : 'danger'}>
        {name} · {label}{Number.isFinite(at) && <> · <TimeAgo at={at} /></>}
      </ChatCardEyebrow>
    </header>
  )
}

/**
 * Cadora Iris card eyebrow (群聊宽版「来源与状态」): a 16px icon and one line of 12px text — the task or source, then
 * its state — tinted by tone. Replaces the id chip + status pill row.
 */
export function ChatCardEyebrow({ icon: Icon, tone = 'neutral', children }: {
  icon: LucideIcon
  tone?: 'neutral' | 'primary' | 'warning' | 'danger' | 'success'
  children: ReactNode
}) {
  return (
    <p data-card-eyebrow={tone} className="iris-card-eyebrow">
      <Icon aria-hidden />
      <span className="min-w-0 truncate">{children}</span>
    </p>
  )
}

export function ReportCard({ children, quoted = false }: { children: ReactNode; quoted?: boolean }) {
  const group = useGroupChatLayout()
  if (quoted) return <article className="pm-source-report">{children}</article>
  return (
    <ChatCard className={group ? 'gap-(--ui-space-12)!' : '[max-inline-size:var(--ui-card-w-report)]! gap-(--ui-space-12)! p-(--ui-space-16)!'}>
      {children}
    </ChatCard>
  )
}

export function ChatCardText({ children }: { children: ReactNode }) {
  return <Text kind="body" render={<div />} className="flex min-w-0 flex-col gap-2">{children}</Text>
}

export function ChatCardMeta({ children, className }: { children: ReactNode; className?: string }) {
  return <Text kind="meta" render={<div />} className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', className)}>{children}</Text>
}

export function ChatCardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <Text kind="title" render={<p />} className={cn('min-w-0 [overflow-wrap:anywhere]', className)}>{children}</Text>
}

/** Render full card copy and keep any Markdown detail in the body. */
export function ChatCardBody({ children, className, detail }: {
  children?: ReactNode
  className?: string
  detail?: string
}) {
  return (
    <Text kind="body" render={<div />} className={cn('min-w-0 text-pretty [overflow-wrap:anywhere]', className)}>
      {children}
      {detail && <Markdown text={detail} />}
    </Text>
  )
}

export function ChatCardInset({ children }: { children: ReactNode }) {
  return <Inset className="flex flex-col gap-2">{children}</Inset>
}

/** Shared look of a full-width clickable row inside the inset area (≥ 44px, hover / active / focus, U-39, U-71). */
export const cardRowClass =
  'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2 text-start text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent'

export function ChatCardActions(props: ComponentProps<typeof ActionRow>) {
  return <ActionRow {...props} />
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
export function TaskCardHead({ chip, children, className, row, line = 'h-lh', title, plain }: {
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
      {chip && <Text kind="title" className={cn('flex flex-none items-center gap-2 lg:contents', line)}>{chip}</Text>}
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

/** Investigation card chips: a source task (evidence) or a follow-up with its title, with the task state on hover. */
export function SourceTaskRef({ id, task, title, label, source, onClick }: {
  id: string
  task?: Task
  title?: string
  label?: string
  source?: string
  onClick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const refresh = useFreshReferences(task?.projectId)
  const showSourceId = useGroupChatLayout()
  const name = [id, source || label || title || task?.title].filter(Boolean).join(' · ')
  const state = task ? t(`taskState.${displayState(task)}`, { defaultValue: '任务未标注处理状态' }) : '当前列表未载入此任务的状态'
  const chip = (
    <span className="inline-flex min-h-6 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-(--ui-border-card) px-2 text-start text-xs font-medium text-(--ui-ink-1) group-hover/report-task:bg-(--ui-surface-3)">
      <span className="size-1.5 shrink-0 rounded-full bg-(--ui-primary)" aria-hidden />
      {source && !showSourceId
        ? <span className="min-w-0 truncate">{source}</span>
        : <span className="shrink-0 whitespace-nowrap tabular-nums">{id}</span>}
      {label && <><span aria-hidden>·</span><span className="min-w-0 truncate">{label}</span><ChevronRight className="size-3 shrink-0" aria-hidden /></>}
    </span>
  )
  if (!onClick) return <span className="inline-flex max-w-full min-w-0" title={name}>{chip}</span>
  return (
    <Tooltip onOpenChange={refresh}>
      <TooltipTrigger
        render={<button
          type="button"
          data-task-ref
          aria-label={name}
          onClick={() => onClick(id)}
          className="group/report-task inline-flex min-h-(--ui-control-h-compact) min-w-0 max-w-full items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-(--ui-focus) [@media(max-width:768px),(pointer:coarse)]:min-h-(--ui-control-h-touch) [@media(max-width:768px),(pointer:coarse)]:min-w-(--ui-control-h-touch)"
        />}
      >
        {chip}
      </TooltipTrigger>
      <TooltipContent>{name} · {state}</TooltipContent>
    </Tooltip>
  )
}
