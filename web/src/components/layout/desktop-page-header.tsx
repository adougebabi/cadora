import type { ReactNode } from 'react'

export function DesktopPageHeader({ project = 'cadora', title, subtitle, actions, testId }: {
  project?: ReactNode
  title: string
  subtitle: ReactNode
  actions?: ReactNode
  testId?: string
}) {
  return (
    <header data-testid={testId} className="sticky top-0 z-20 bg-sidebar pt-3.5 pe-3.5">
      <div className="flex min-h-12 flex-wrap items-center gap-x-3 rounded-xl border bg-background px-4">
        <div className="min-w-0 flex-1 basis-40">
          <h1 className="truncate text-[15px] font-semibold">{project} <span className="font-normal text-muted-foreground">/ {title}</span></h1>
          <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
        </div>
        {actions && (
          <div className="flex max-w-full flex-wrap items-center text-muted-foreground [&_[data-slot=button]:not([data-button-variant])]:rounded-full [&_svg]:size-[18px]">
            {actions}
          </div>
        )}
      </div>
    </header>
  )
}
