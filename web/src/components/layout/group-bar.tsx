import type { ReactNode } from 'react'
import { TabsList } from '@/components/ui/tabs'
import { BookOpen, ClipboardList, Clock, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useIsDesktop } from '@/lib/use-desktop'
import type { GroupView } from '@/store/ui'
import { DesktopPageHeader } from './desktop-page-header'
import { PageTopBar } from './page-top-bar'
import { SubHeaderBar } from './sub-header-bar'

export type ProjectView = GroupView | 'automations'

export const PROJECT_VIEWS: { value: ProjectView; label: string; icon: typeof MessageSquare }[] = [
  { value: 'chat', label: '群聊', icon: MessageSquare },
  { value: 'board', label: '任务看板', icon: ClipboardList },
  { value: 'knowledge', label: '项目知识', icon: BookOpen },
  { value: 'automations', label: '自动化', icon: Clock },
]

export function DesktopProjectBar({ name, view, boardCount, online, knowledgeCount, tabletStatus, actions, avatar }: {
  name: string; view: ProjectView
  avatar?: ReactNode
  boardCount?: number; online?: number; knowledgeCount?: number
  tabletStatus: { online: string; onlineCount?: number; board: string | number; knowledge: string | number; pendingKnowledge?: boolean }
  actions: ReactNode
}) {
  const wide = useIsDesktop()
  const status = !wide ? tabletStatus : undefined
  const counts = { board: status?.board ?? boardCount, knowledge: status?.knowledge ?? knowledgeCount }
  const title = view === 'chat' ? '项目组' : PROJECT_VIEWS.find(item => item.value === view)!.label
  const subtitle = <span className="flex items-center gap-1.5">
    <span aria-hidden className={cn('size-1.5 rounded-full', status && 'shrink-0', (status ? status.onlineCount : online) ? 'bg-running-ink' : 'bg-muted-foreground')}/>
    {status ? <span className="truncate" title={status.online}>{status.online}</span> : <>在线智能体 {online ?? '未知'}</>}
  </span>
  const navigation = (
    <nav aria-label="项目导航" data-project-subnav className="min-w-0 flex-1 overflow-hidden">
      <TabsList label="项目导航" value={view}
        className="border-b-0 [&_[role=tablist]]:gap-(--ui-space-8) xl:[&_[role=tablist]]:gap-(--ui-space-16)"
        items={PROJECT_VIEWS.map(({ value, label, icon: Icon }) => ({
          value,
          label: <><Icon className="size-(--ui-space-16)" aria-hidden />{value === 'chat' ? '项目群聊' : label}
            {(value === 'board' || value === 'knowledge') && <span>({counts[value] ?? '未知'})</span>}
            {value === 'knowledge' && status?.pendingKnowledge && <span className="text-(--ui-warning-ink)">待审</span>}</>,
        }))}
      />
    </nav>
  )
  const buttons = <div className="flex shrink-0 items-center gap-0.5">{actions}</div>

  if (!wide) {
    return <div className="sticky top-0 z-20 shrink-0">
      <PageTopBar desktop testId="group-bar" project={name} title={title} subtitle={subtitle} action={buttons} />
      <SubHeaderBar className="min-w-0 shrink-0 border-b border-(--ui-border-card) bg-(--bg-surface) px-(--ui-space-24)">
        {navigation}
      </SubHeaderBar>
    </div>
  }

  // Cadora Iris 项目页头: avatar + project name, the views as full-height underline tabs in the middle,
  // then the actions. The h1 still ends with the view name for assistive tech.
  const centered = (
    <nav aria-label="项目导航" data-project-subnav className="flex min-w-0 items-stretch">
      <TabsList label="项目导航" value={view}
        className="h-full border-b-0 [&_[role=tablist]]:h-full [&_[role=tablist]]:gap-(--ui-space-24) [&_[role=tab]]:h-full [&_[role=tab]]:pb-0 [&_[role=tab]]:items-center [&_[role=tab]]:text-(length:--ui-text-chat) [&_[role=tab][data-active]]:font-semibold"
        items={PROJECT_VIEWS.map(({ value, label }) => ({
          value,
          label: <>{value === 'chat' ? '项目群聊' : label}
            {(value === 'board' || value === 'knowledge') && <span className="tabular-nums">({counts[value] ?? '未知'})</span>}</>,
        }))}
      />
    </nav>
  )
  return (
    <DesktopPageHeader testId="group-bar" project={name} title={title} subtitle={subtitle}
      leading={avatar} heading={name}
      center={centered}
      actions={buttons} />
  )
}
