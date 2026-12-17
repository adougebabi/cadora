import type { ReactNode } from 'react'
import { Chip } from '@/components/patterns'
import { BookOpen, ClipboardList, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { GroupView } from '@/store/ui'
import { desktopConversationHeaderStyles } from '@/components/layout/conversation-header-styles'

export const PROJECT_VIEWS: { value: GroupView; label: string; icon: typeof MessageSquare }[] = [
  { value: 'chat', label: '群聊', icon: MessageSquare },
  { value: 'board', label: '任务看板', icon: ClipboardList },
  { value: 'knowledge', label: '项目知识', icon: BookOpen },
]

export function DesktopProjectBar({name, view, onChange, boardCount, online, knowledgeCount, actions}: {
  name: string; view?: GroupView; onChange: (view: GroupView) => void
  boardCount?: number; online?: number; knowledgeCount?: number; actions: ReactNode
}) {
  const styles = desktopConversationHeaderStyles
  return (
    <header data-testid="group-bar" className={styles.row}>
      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{name} <span className={styles.titleSuffix}>/ {view ? '项目组' : '空间'}</span></h1>
        <div className={styles.subtitle}>
          <span className={cn('size-1.5 rounded-full', online ? 'bg-running-ink' : 'bg-muted-foreground')}/>
          在线智能体 {online ?? '未知'}
        </div>
      </div>
      <nav className="flex flex-wrap gap-1.5" aria-label="项目导航">
        {PROJECT_VIEWS.map(({value,label,icon: Icon}) => (
          <Chip key={value} pressed={view === value} onPressedChange={() => onChange(value)}>
            <Icon aria-hidden />
            {value === 'chat' ? '项目群聊' : label}
            {value !== 'chat' && <span>({(value === 'board' ? boardCount : knowledgeCount) ?? '未知'})</span>}
          </Chip>
        ))}
      </nav>
      <div className={styles.actions}>{actions}</div>
    </header>
  )
}
