import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ViewHeader } from './view-header'

export function DesktopPageHeader({ project, title, subtitle, actions, testId, className, compact = false, leading, heading, center }: {
  project?: ReactNode
  title: string
  /** Shown before the title block (project avatar). */
  leading?: ReactNode
  /** Visible heading content in place of "project / title"; the h1 keeps `title` as its accessible end. */
  heading?: ReactNode
  /** Full-height middle slot (project views' tabs). */
  center?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  testId?: string
  className?: string
  compact?: boolean
}) {
  // PC pages share the Cadora Channels 48px view header; `center` (old tab slot) joins the actions.
  if (!compact) return (
    <ViewHeader testId={testId} className={className} title={title} leading={leading}
      heading={heading ?? (project ? <>{project} <span className="font-normal text-(--iris-muted)">/ {title}</span></> : undefined)}
      status={subtitle ? <span className="truncate text-(length:--ui-text-3) text-(--iris-muted)">{subtitle}</span> : undefined}
      actions={center || actions ? <>{center}{actions}</> : undefined} />
  )
  return (
    <header data-testid={testId} data-page-header="desktop" data-page-top-bar="desktop" className={cn(
      'flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 bg-background px-4',
      !compact && 'lg:h-(--ui-page-header-h) lg:flex-nowrap lg:justify-between lg:border-b lg:border-(--ui-border-card) lg:bg-(--ui-surface-2) lg:px-8',
      className,
    )}>
      {leading && <div className="flex shrink-0 items-center">{leading}</div>}
      <div className={cn('min-w-0 flex-1 basis-40', !compact && 'lg:basis-0')}>
        <h1 className={cn('truncate text-(length:--ui-text-chat) font-semibold', !compact && 'lg:text-(length:--ui-text-1) lg:leading-[30px] lg:font-bold')} title={title}>
          {heading ? <>{heading}<span className="sr-only"> / {title}</span></>
            : project ? <>{project} <span className="font-normal text-muted-foreground">/ {title}</span></> : title}
        </h1>
        {subtitle && <div className={cn('truncate text-(length:--ui-text-3) leading-4 text-muted-foreground', !compact && 'lg:mt-(--ui-space-2) lg:text-(length:--ui-text-detail) lg:leading-5 lg:text-(--iris-muted)')}>{subtitle}</div>}
      </div>
      {center && <div className="flex shrink-0 self-stretch">{center}</div>}
      {actions && <div className={cn('flex min-w-0 max-w-full flex-wrap items-center gap-4 text-(--ui-ink-2) lg:flex-nowrap', center && 'lg:flex-1 lg:basis-0 lg:justify-end', '[&_[data-slot=button]:not([data-button-variant])]:rounded-full [&_svg]:size-4.5')}>{actions}</div>}
    </header>
  )
}
