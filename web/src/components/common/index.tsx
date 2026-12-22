import { NavigationMenu } from '@/components/layout/menu'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useRouter } from '@tanstack/react-router'
import { AlertTriangle, ChevronLeft, RotateCw, type LucideIcon } from 'lucide-react'
import type { UseQueryResult } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import {
  Action, Badge, CopyCommand as PatternCopyCommand, EmptyState as PatternEmptyState,
  Section as PatternSection, Segmented as PatternSegmented,
} from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { roleColor, taskStateMeta, pillPalette, pillStyle, toneDot, type Tone } from '@/lib/status'
import type { Role } from '@/lib/types'
import { isRunningTask, type DisplayState } from '@/lib/queue'

// ---------- time ----------

export function useTimeAgo() {
  const { t } = useTranslation()
  return (at: number) => {
    const m = Math.round((Date.now() - at) / 60_000)
    if (m < 1) return t('time.now')
    if (m < 60) return t('time.minutes', { count: m })
    const h = Math.round(m / 60)
    if (h < 24) return t('time.hours', { count: h })
    return t('time.days', { count: Math.round(h / 24) })
  }
}

export function TimeAgo({ at, className }: { at: number; className?: string }) {
  const ago = useTimeAgo()
  const exact = new Date(at).toLocaleString('zh-CN')
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            dateTime={new Date(at).toISOString()}
            tabIndex={0}
            className={cn('cursor-default text-xs text-muted-foreground tabular-nums underline decoration-dotted decoration-border underline-offset-3 outline-none focus-visible:text-foreground', className)}
          />
        }
      >
        {ago(at)}
      </TooltipTrigger>
      <TooltipContent className="font-mono tabular-nums">{exact}</TooltipContent>
    </Tooltip>
  )
}

// ---------- status ----------

export function Pill({ tone, children, className, dot, icon, ...props }: {
  tone: Tone
  children: ReactNode
  className?: string
  dot?: boolean
  icon?: LucideIcon
}) {
  const palette = pillPalette[tone]
  const Icon = icon ?? pillStyle[palette].icon
  return <Badge {...props} tone={tone} data-pill={palette} icon={Icon && <Icon />} dot={dot} className={className}>{children}</Badge>
}

export function TaskStateBadge({ state, className }: { state: DisplayState; className?: string }) {
  const { t } = useTranslation()
  const { tone, icon: Icon } = taskStateMeta[state]
  const running = state === 'planning' || (state !== 'awaiting_design' && state !== 'awaiting_plan' && isRunningTask({ state }))
  const badgeTone = running ? 'running' : tone
  return <Badge tone={badgeTone} data-pill={pillPalette[tone]} icon={<Icon />} className={className}>{t(`taskState.${state}`)}</Badge>
}

export function StatusDot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  return (
    <span className="relative inline-flex size-2.5">
      {pulse && <span className={cn('absolute inset-0 animate-ping rounded-full opacity-60', toneDot[tone])} />}
      <span className={cn('relative inline-flex size-2.5 rounded-full', toneDot[tone])} />
    </span>
  )
}

// ---------- avatars ----------

export function RoleAvatar({ role, label, size = 'md', className }: { role: Role | 'inbox'; label: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const sizes = { sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-12 text-base' }
  return (
    <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-(--ui-white) dark:text-background', roleColor[role], sizes[size], className)}>
      {label}
    </span>
  )
}

// ---------- page chrome ----------

export function PageHeader({ title, subtitle, back, actions }: { title: ReactNode; subtitle?: ReactNode; back?: boolean | "home" | "previous"; actions?: ReactNode }) {
  const { t } = useTranslation()
  const router = useRouter()
  const previous = back === 'previous'
  function goBack() {
    if (back === 'home' || (previous && !router.history.canGoBack())) {
      return router.navigate({ to: '/' })
    }
    router.history.back()
  }
  return (
    <header className={cn('pt-safe sticky top-0 z-20 backdrop-blur', previous ? 'bg-inherit' : 'border-b bg-background/90 supports-[backdrop-filter]:bg-background/75')}>
      <div className={cn('flex items-center gap-2 px-2', previous ? 'h-12' : 'min-h-14 max-lg:py-2 lg:h-14 lg:gap-1 lg:px-4')}>
        {back !== "home" && !previous && <NavigationMenu />}
        {back && (
          <Action variant="ghost" iconOnly aria-label={t('nav.back')} className="lg:hidden" onClick={goBack}>
            <ChevronLeft />
          </Action>
        )}
        <div className={cn('min-w-0 flex-1', !back && 'pl-2 lg:pl-0')}>
          <h1 className="truncate text-[17px] leading-tight font-semibold">{title}</h1>
          {subtitle && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
    </header>
  )
}

export function Section({ title, action, children, className }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <PatternSection title={title} action={action} className={className}>{children}</PatternSection>
}

export function Segmented<T extends string>({ value, options, onChange, label, as = 'radio' }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; as?: 'radio' | 'tabs' }) {
  return <PatternSegmented as={as} label={label} value={value} options={options} onChange={onChange} />
}

// ---------- the three states (frontend-spec §5) ----------

export function ListSkeleton({ rows = 5, avatar = true }: { rows?: number; avatar?: boolean }) {
  return (
    <div className="space-y-3 p-4" aria-busy>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          {avatar && <Skeleton className="w-(--ui-space-16) rounded-full" />}
          <div className="flex-1 space-y-2">
            <Skeleton className="w-1/3" />
            <Skeleton className="w-2/3" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ title, detail, action, icon }: { title: string; detail?: string; action?: ReactNode; icon?: ReactNode }) {
  return <PatternEmptyState scope="section" reason="new" title={title} detail={detail} icon={icon} actionContent={action} />
}

export function ErrorState({ onRetry, title, detail, retry }: { onRetry: () => void; title?: string; detail?: string; retry?: string }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-destructive/12 text-destructive">
        <AlertTriangle className="size-5" />
      </div>
      <p className="text-[15px] font-medium">{title ?? t('state.errorTitle')}</p>
      <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">{detail ?? t('state.errorDetail')}</p>
      <Action variant="secondary" className="mt-4" onClick={onRetry}>
        <RotateCw />
        {retry ?? t('state.retry')}
      </Action>
    </div>
  )
}

/**
 * Renders one of loading / error / empty / content for a query, so no data view can forget a state.
 */
export function QueryView<T>({
  query,
  isEmpty,
  loading,
  empty,
  error,
  children,
}: {
  query: Pick<UseQueryResult<T>, 'data' | 'isPending' | 'isError'> & { refetch: () => unknown }
  isEmpty?: (data: T) => boolean
  loading?: ReactNode
  empty: ReactNode
  /** Custom error state; defaults to the generic one. */
  error?: (retry: () => void) => ReactNode
  children: (data: T) => ReactNode
}) {
  if (query.isPending) return <>{loading ?? <ListSkeleton />}</>
  if (query.isError && query.data === undefined) return <>{error ? error(() => query.refetch()) : <ErrorState onRetry={() => query.refetch()} />}</>
  const data = query.data
  const blank = data == null || (Array.isArray(data) && data.length === 0) || (isEmpty?.(data) ?? false)
  if (blank) return <>{empty}</>
  return <>{children(data)}</>
}

/** A shell command to run by hand, with a copy button. */
export function CopyCommand({ command, label }: { command: string; label: string }) {
  return <PatternCopyCommand command={command} label={label} />
}
