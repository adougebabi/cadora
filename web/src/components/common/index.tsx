import { NavigationMenu } from '@/components/layout/menu'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useRouter } from '@tanstack/react-router'
import { AlertTriangle, Check, ChevronLeft, Copy, Inbox, RotateCw, type LucideIcon } from 'lucide-react'
import { MobileBackButton } from '@/components/layout/mobile-chat-bar'
import type { UseQueryResult } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { roleColor, taskStateMeta, pillPalette, pillStyle, toneDot, type Tone } from '@/lib/status'
import type { Role } from '@/lib/types'
import type { DisplayState } from '@/lib/queue'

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
  return (
    <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString('zh-CN')} className={cn('text-xs text-muted-foreground tabular-nums', className)}>
      {ago(at)}
    </time>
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
  const style = pillStyle[palette]
  const Icon = icon ?? style.icon
  return (
    <span {...props} data-pill={palette} className={cn('inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium', style.className, className)}>
      {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden /> : dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  )
}

export function TaskStateBadge({ state, className }: { state: DisplayState; className?: string }) {
  const { t } = useTranslation()
  const meta = taskStateMeta[state]
  return (
    <Pill tone={meta.tone} icon={meta.icon} className={className}>
      {t(`taskState.${state}`)}
    </Pill>
  )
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
    <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white dark:text-background', roleColor[role], sizes[size], className)}>
      {label}
    </span>
  )
}

// ---------- page chrome ----------

export function PageHeader({ title, subtitle, back, actions, sharedBack = false }: { title: ReactNode; subtitle?: ReactNode; back?: boolean | "home" | "previous"; actions?: ReactNode; sharedBack?: boolean }) {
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
          {sharedBack ? <MobileBackButton label={t('nav.back')} onClick={goBack} className="lg:hidden" /> : <Button variant="ghost" size="icon-touch" aria-label={t('nav.back')} className="lg:hidden" onClick={goBack}>
            <ChevronLeft />
          </Button>}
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
  return (
    <section className={cn('space-y-2', className)}>
      <div className="flex items-center justify-between px-1">
        <h2 className="text-[13px] font-medium text-muted-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/**
 * Pill switcher. As="radio" picks a value; as="tabs" switches content panels (tablist / tab semantics).
 * Both support ←/→, Home/End and take one Tab stop (ui-spec A-03).
 */
export function Segmented<T extends string>({ value, options, onChange, label, as = 'radio' }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; as?: 'radio' | 'tabs' }) {
  const tabs = as === 'tabs'
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = options.findIndex((o) => o.value === value)
    const next = e.key === 'ArrowRight' ? (i + 1) % options.length : e.key === 'ArrowLeft' ? (i - 1 + options.length) % options.length : e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : -1
    if (next < 0) return
    e.preventDefault()
    onChange(options[next].value)
    ;(e.currentTarget.children[next] as HTMLElement | undefined)?.focus()
  }
  return (
    <div role={tabs ? 'tablist' : 'radiogroup'} aria-label={label} onKeyDown={onKeyDown} className="inline-flex rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role={tabs ? 'tab' : 'radio'}
          aria-checked={tabs ? undefined : value === o.value}
          aria-selected={tabs ? value === o.value : undefined}
          tabIndex={value === o.value ? 0 : -1}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-9 min-w-16 rounded-md px-3 text-[13px] font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            value === o.value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground active:text-foreground',
            'whitespace-nowrap select-none',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------- the three states (frontend-spec §5) ----------

export function ListSkeleton({ rows = 5, avatar = true }: { rows?: number; avatar?: boolean }) {
  return (
    <div className="space-y-3 p-4" aria-busy>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          {avatar && <Skeleton className="size-10 rounded-full" />}
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ title, detail, action, icon }: { title: string; detail?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">{icon ?? <Inbox className="size-5" />}</div>
      <p className="text-[15px] font-medium">{title}</p>
      {detail && <p className="mt-1 max-w-xs text-[13px] text-muted-foreground">{detail}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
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
      <Button variant="outline" size="touch" className="mt-4" onClick={onRetry}>
        <RotateCw />
        {retry ?? t('state.retry')}
      </Button>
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
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-stretch gap-2">
      <pre className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs select-text">{command}</pre>
      <Button
        variant="outline"
        size="icon-touch"
        aria-label={label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(command)
          } catch {
            /* clipboard may be blocked; the command stays visible to copy by hand */
          }
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}
