import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { desktopConversationHeaderStyles as styles } from './conversation-header-styles'

export function DesktopPageHeader({ project, title, subtitle, actions, testId, className }: {
  project?: ReactNode
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  testId?: string
  className?: string
}) {
  return (
    <header data-testid={testId} className={cn(styles.row, className)}>
      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{project ? <>{project} <span className={styles.titleSuffix}>/ {title}</span></> : title}</h1>
        {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className={cn(styles.actions, 'max-w-full flex-wrap')}>{actions}</div>}
    </header>
  )
}
