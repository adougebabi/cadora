import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { TabsList } from '@/components/ui/tabs'
import type { GroupView } from '@/store/ui'
import { useIsDesktop } from '@/lib/use-desktop'
import { SubHeaderBar } from './sub-header-bar'
import './project-header.css'

export type ProjectView = GroupView | 'automations'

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
}

function title(view: ProjectView) {
  return view === 'chat' ? '项目组' : PROJECT_VIEWS.find(item => item.value === view)!.label
}

/** Cadora Iris 项目页头 · 桌面: team avatar + name + status, full-height view tabs, actions. */
export function DesktopProjectBar({ name, view, avatar, status, active, counts, actions }: HeaderProps) {
  const wide = useIsDesktop()
  const tabs = (
    <TabsList label="项目导航" value={view} className="iris-project-tabs"
      items={PROJECT_VIEWS.map(({ value, label }) => ({
        value,
        label,
        suffix: (value === 'board' || value === 'knowledge') && counts[value] !== undefined
          ? <span className="iris-tab-count tabular-nums">{counts[value]}</span> : undefined,
      }))}
    />
  )
  if (!wide) return (
    <div className="sticky top-0 z-20 shrink-0">
      <header data-testid="group-bar" data-page-header="desktop" data-page-top-bar="desktop"
        className="iris-project-header flex h-(--ui-page-header-h) items-center gap-4 px-8">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          {avatar && <span className="flex shrink-0">{avatar}</span>}
          <div className="min-w-0">
            <h1 className="truncate" title={name}>{name}<span className="sr-only"> / {title(view)}</span></h1>
            <div className="iris-project-sub mt-(--ui-space-4)" data-idle={active ? undefined : ''}>{status}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-4">{actions}</div>
      </header>
      <SubHeaderBar pinned={false} className="iris-project-subnav h-12 border-b border-(--ui-border-card) bg-(--iris-header-bg) px-8">
        <nav aria-label="项目导航" data-project-subnav className="flex h-full min-w-0 items-stretch">{tabs}</nav>
      </SubHeaderBar>
    </div>
  )
  return (
    <header data-testid="group-bar" data-page-header="desktop" data-page-top-bar="desktop"
      className="iris-project-header sticky top-0 z-20 grid h-(--ui-page-header-h) shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6 px-8">
      <div className="flex min-w-0 items-center gap-3.5">
        {avatar && <span className="flex shrink-0">{avatar}</span>}
        <div className="min-w-0">
          <h1 className="truncate" title={name}>{name}<span className="sr-only"> / {title(view)}</span></h1>
          <div className="iris-project-sub mt-(--ui-space-4)" data-idle={active ? undefined : ''}>{status}</div>
        </div>
      </div>
      <nav aria-label="项目导航" data-project-subnav className="flex h-full min-w-0 items-stretch">
        {tabs}
      </nav>
      <div className="flex min-w-0 items-center justify-end gap-4">{actions}</div>
    </header>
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
