import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The project pane starts one border pixel inside the desktop workspace inset.
export const PROJECT_PANE_INSET = 'lg:pt-3.5 lg:pe-3.5'

export function DesktopConversationHeader({ testId, project = 'cadora', title, subtitle, navigation, actions, inProjectPane, divider = true }: {
  testId: string
  project?: ReactNode
  title: string
  subtitle: ReactNode
  navigation?: ReactNode
  actions?: ReactNode
  inProjectPane?: boolean
  divider?: boolean
}) {
  const header = (
    <header data-testid={testId} className={cn(
      'flex min-h-12 shrink-0 items-center gap-x-3 bg-background px-4',
      divider ? 'shadow-[inset_0_-1px_var(--border)]' : 'flex-wrap',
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

  if (inProjectPane) return header

  return (
    <div className={cn('sticky top-0 z-20 shrink-0 bg-background', PROJECT_PANE_INSET)}>
      <div className="lg:px-px lg:pt-px">{header}</div>
    </div>
  )
}
