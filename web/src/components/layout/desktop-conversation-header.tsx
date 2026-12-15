import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { desktopConversationHeaderStyles, PROJECT_PANE_INSET } from '@/components/layout/conversation-header-styles'

export function DesktopConversationHeader({ testId, project = 'cadora', title, subtitle, actions }: {
  testId: string
  project?: ReactNode
  title: string
  subtitle: ReactNode
  actions?: ReactNode
}) {
  const styles = desktopConversationHeaderStyles
  return (
    <div className={cn('sticky top-0 z-20 shrink-0 bg-background', PROJECT_PANE_INSET)}>
      <div className="lg:px-px lg:pt-px">
        <header data-testid={testId} className={styles.row}>
          <div className={styles.titleBlock}>
            <h1 className={styles.title}>{project} <span className={styles.titleSuffix}>/ {title}</span></h1>
            <div className={cn(styles.subtitle, 'min-w-0 overflow-hidden whitespace-nowrap')}>{subtitle}</div>
          </div>
          <div className={styles.actions}>{actions}</div>
        </header>
      </div>
    </div>
  )
}
