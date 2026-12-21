import type { ReactNode } from 'react'
import { TabsList } from '@/components/ui/tabs'
import { BookOpen, ClipboardList, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { GroupView } from '@/store/ui'
import { DesktopPageHeader } from './desktop-page-header'

export const PROJECT_VIEWS: { value: GroupView; label: string; icon: typeof MessageSquare }[] = [
  { value: 'chat', label: '群聊', icon: MessageSquare },
  { value: 'board', label: '任务看板', icon: ClipboardList },
  { value: 'knowledge', label: '项目知识', icon: BookOpen },
]

export function DesktopProjectBar({name, view, boardCount, online, knowledgeCount, actions}: {
  name: string; view: GroupView; onChange?: (view: GroupView) => void
  boardCount?: number; online?: number; knowledgeCount?: number; actions: ReactNode
}) {
  return (
    <DesktopPageHeader testId="group-bar" project={name}
      title={view === 'chat' ? '项目组' : view === 'board' ? '任务看板' : '项目知识'}
      subtitle={<span className="flex items-center gap-1.5">
        <span aria-hidden className={cn('size-1.5 rounded-full', online ? 'bg-running-ink' : 'bg-muted-foreground')}/>
        在线智能体 {online ?? '未知'}
      </span>}
      actions={<div className="flex min-w-0 items-center gap-3">
        <nav aria-label="项目导航" className="min-w-0 flex-1 overflow-hidden">
          <TabsList label="项目导航" value={view} className="border-b-0"
            items={PROJECT_VIEWS.map(({ value, label, icon: Icon }) => ({
              value,
              label: <><Icon className="size-4" aria-hidden />{value === 'chat' ? '项目群聊' : label}
                {value !== 'chat' && <span>({(value === 'board' ? boardCount : knowledgeCount) ?? '未知'})</span>}</>,
            }))}
          />
        </nav>
        <div className="flex shrink-0 items-center gap-0.5">{actions}</div>
      </div>}
    />
  )
}
