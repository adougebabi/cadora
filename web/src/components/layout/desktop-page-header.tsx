import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { desktopConversationHeaderStyles as styles } from './conversation-header-styles'

export function DesktopPageHeader({ project, title, subtitle, actions, testId, className, layout }: {
  project?: ReactNode
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  testId?: string
  className?: string
  layout?: 'standard'
}) {
  return (
    <header data-testid={testId} className={cn(layout === 'standard'
      ? 'flex h-14 shrink-0 items-center justify-between gap-3 border-b border-(--border-default) bg-(--bg-surface) px-6'
      : styles.row, className)}>
      <div className={layout === 'standard' ? 'min-w-0 flex-1' : styles.titleBlock}>
        <h1 className={layout === 'standard' ? 'truncate text-base font-semibold' : styles.title}>{project ? <>{project} <span className={styles.titleSuffix}>/ {title}</span></> : title}</h1>
        {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className={layout === 'standard' ? 'flex shrink-0 items-center' : cn(styles.actions, 'max-w-full flex-wrap')}>{actions}</div>}
    </header>
  )
}
