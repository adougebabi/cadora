import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function DesktopPageHeader({ project, title, subtitle, navigation, actions, testId, className }: {
  project?: ReactNode
  title: string
  subtitle?: ReactNode
  navigation?: ReactNode
  actions?: ReactNode
  testId?: string
  className?: string
}) {
  return (
    <header data-testid={testId} className={cn('flex h-14 shrink-0 items-center justify-between gap-3 border-b border-(--border-default) bg-(--bg-surface) px-6', className)}>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-base leading-5 font-semibold">
          {project ? <>{project} <span className="font-normal text-muted-foreground">/ {title}</span></> : title}
        </h1>
        {subtitle && <div className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</div>}
      </div>
      {navigation}
      {actions && <div className="flex shrink-0 items-center">{actions}</div>}
    </header>
  )
}
