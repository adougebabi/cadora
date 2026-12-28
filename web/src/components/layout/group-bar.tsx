import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { BookOpen, Bot, ChevronLeft, Columns3, MessageCircle } from 'lucide-react'
import { ViewHeader } from './view-header'
import { TabsList } from '@/components/ui/tabs'
import type { GroupView } from '@/store/ui'
import './project-header.css'

export type ProjectView = GroupView | 'automations'

const VIEW_ICONS = { chat: MessageCircle, board: Columns3, knowledge: BookOpen, automations: Bot } as const

export const PROJECT_VIEWS: { value: ProjectView; label: string; short: string }[] = [
  { value: 'chat', label: '项目群聊', short: '群聊' },
  { value: 'board', label: '任务看板', short: '看板' },
  { value: 'knowledge', label: '项目知识', short: '知识' },
  { value: 'automations', label: '自动化', short: '自动化' },
]

type HeaderProps = {
  name: string
  view: ProjectView
  avatar?: ReactNode
  /** "5 位成员 · 3 位正在工作" */
  status: string
  active: boolean
  counts: { board?: number; knowledge?: number }
  actions: ReactNode
  /** PC: replaces the "N 位成员正在工作" line, e.g. with the task filter chip. */
  statusSlot?: ReactNode
}

/** Cadora Channels 当前视图标题 (48px): fold toggle, view icon + name, one status slot, the view's own actions.
 * The project name lives in the identity bar and the views in the project column. */
export function DesktopProjectBar({ name, view, status, active, statusSlot, actions }: HeaderProps) {
  const Icon = VIEW_ICONS[view]
  return (
    <ViewHeader testId="group-bar" icon={<Icon aria-hidden />} title={view === 'knowledge' ? '项目规范' : PROJECT_VIEWS.find(item => item.value === view)!.label} accessibleSuffix={name}
      status={statusSlot ?? (view === 'chat' ? <span className="iris-project-sub" data-idle={active ? undefined : ''}>{status.split(' · ').at(-1)?.replace(/^(\d+) 位正在工作$/, '$1 位成员正在工作')}</span> : undefined)}
      actions={actions} />
  )
}

/** Cadora Iris 项目页头 · 手机: back, team avatar, name + status, icon actions; then four equal view tabs. */
export function MobileProjectBar({ name, view, avatar, status, active, counts, actions }: HeaderProps) {
  const router = useRouter()
  return (
    <div className="iris-project-header pt-safe sticky top-0 z-30 shrink-0" data-mobile-project-head>
      <header data-testid="group-bar" data-page-top-bar="mobile" data-mobile-page-header className="flex h-(--ui-page-header-mobile-h) min-w-0 items-center ps-(--ui-space-10) pe-(--ui-space-10)">
        <button type="button" className="iris-icon-btn" aria-label="返回工作台" onClick={() => void router.navigate({ to: '/' })}>
          <ChevronLeft aria-hidden className="size-(--ui-icon-lg)!" />
        </button>
        {avatar && <span className="ms-1.5 flex shrink-0" data-mobile-header-leading>{avatar}</span>}
        <div className="ms-2.5 min-w-0 flex-1" data-mobile-header-titles>
          <h1 className="truncate text-(length:--ui-text-page-header-mobile)! leading-6!" title={name} data-mobile-header-title>{name}</h1>
          <div className="iris-project-sub mt-1" data-idle={active ? undefined : ''}>{status}</div>
        </div>
        <div className="flex shrink-0 items-center gap-(--ui-space-2)" data-page-top-bar-action>{actions}</div>
      </header>
      <TabsList label="项目导航" value={view} fill data-testid="group-view-tabs" className="iris-project-tabs-m"
        items={PROJECT_VIEWS.map(({ value, label, short }) => ({
          value,
          label: short,
          accessibleLabel: (value === 'board' || value === 'knowledge') && counts[value] !== undefined ? `${label} ${counts[value]}` : label,
          suffix: (value === 'board' || value === 'knowledge') && counts[value] !== undefined
            ? <span className="iris-tab-count tabular-nums" aria-hidden>{counts[value]}</span> : undefined,
        }))}
      />
    </div>
  )
}
