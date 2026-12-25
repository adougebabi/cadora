import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function DesktopPageHeader({ project, title, subtitle, actions, testId, className, compact = false }: {
  project?: ReactNode
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  testId?: string
  className?: string
  compact?: boolean
}) {
  return (
    <header data-testid={testId} data-page-header="desktop" data-page-top-bar="desktop" className={cn(
      'flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 bg-background px-4',
      !compact && 'lg:h-(--ui-page-header-h) lg:flex-nowrap lg:justify-between lg:border-b lg:border-[var(--border-default)] lg:bg-[var(--bg-surface)] lg:px-(--ui-space-24)',
      className,
    )}>
      <div className={cn('min-w-0 flex-1 basis-40', !compact && 'lg:basis-0')}>
        <h1 className={cn('truncate text-(length:--ui-text-chat) font-semibold', !compact && 'lg:text-(length:--ui-text-1) lg:leading-snug')} title={title}>
          {project ? <>{project} <span className="font-normal text-muted-foreground">/ {title}</span></> : title}
        </h1>
        {subtitle && <div className={cn('truncate text-(length:--ui-text-3) leading-4 text-muted-foreground', !compact && 'lg:mt-(--ui-space-4) lg:text-(length:--ui-text-detail) lg:leading-5')}>{subtitle}</div>}
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-muted-foreground lg:flex-nowrap [&_[data-slot=button]:not([data-button-variant])]:rounded-full [&_svg]:size-4.5">{actions}</div>}
    </header>
  )
}
