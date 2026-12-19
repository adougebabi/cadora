import type { ReactNode } from 'react'
import { Tabs } from '@/components/ui/tabs'
import { Action } from '@/components/patterns'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { BookOpen, ChevronDown, ClipboardList, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { GroupView } from '@/store/ui'
import { desktopConversationHeaderStyles } from '@/components/layout/conversation-header-styles'

export const PROJECT_VIEWS: { value: GroupView; label: string; icon: typeof MessageSquare }[] = [
  { value: 'chat', label: '群聊', icon: MessageSquare },
  { value: 'board', label: '任务看板', icon: ClipboardList },
  { value: 'knowledge', label: '项目知识', icon: BookOpen },
]

export function DesktopProjectBar({name, view, onChange, boardCount, online, knowledgeCount, actions}: {
  name: string; view: GroupView; onChange: (view: GroupView) => void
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
      {view === 'knowledge' ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Action variant="ghost" size="compact" aria-label="切换项目视图" />}>
            <BookOpen aria-hidden />项目知识<ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={view} onValueChange={next => {
              const item = PROJECT_VIEWS.find(({ value }) => value === next)
              if (item) onChange(item.value)
            }}>
              {PROJECT_VIEWS.map(({ value, label, icon: Icon }) => (
                <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                  <Icon aria-hidden />{label}
                  {value !== 'chat' && <span>({(value === 'board' ? boardCount : knowledgeCount) ?? '未知'})</span>}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <nav aria-label="项目导航" className="min-w-0 max-w-full">
          <Tabs label="项目导航" value={view} onChange={onChange} className="w-auto max-w-full"
            items={PROJECT_VIEWS.map(({ value, label, icon: Icon }) => ({
              value,
              label: <><Icon className="size-4" aria-hidden />{value === 'chat' ? '项目群聊' : label}
                {value !== 'chat' && <span>({(value === 'board' ? boardCount : knowledgeCount) ?? '未知'})</span>}</>,
            }))}
          />
        </nav>
      )}
      <div className={styles.actions}>{actions}</div>
    </header>
  )
}
