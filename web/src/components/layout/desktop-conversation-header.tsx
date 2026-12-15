import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function DesktopConversationHeader({ testId, project = 'cadora', title, subtitle, navigation, actions }: {
  testId: string
  project?: ReactNode
  title: string
  subtitle: ReactNode
  navigation?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header data-testid={testId} className={cn(
      'flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 bg-background px-4',
      // The project views already draw the separator below their toolbar.
      !navigation && 'sticky top-0 z-20 shadow-[inset_0_-1px_var(--border)]',
    )}>
      <div className="min-w-0 flex-1 basis-40">
        <h1 className="truncate text-[15px] font-semibold">{project} <span className="font-normal text-muted-foreground">/ {title}</span></h1>
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs text-muted-foreground">{subtitle}</div>
      </div>
      {navigation}
      <div className="flex items-center text-muted-foreground [&_[data-slot=button]]:rounded-full [&_svg]:size-[18px]">
        {actions}
      </div>
    </header>
  )
}
