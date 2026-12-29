import type { ReactNode } from 'react'
import { useParams } from '@tanstack/react-router'
import { BookOpen, Bot, Columns3, MessageCircle } from 'lucide-react'
import { ViewHeader } from './view-header'
import { MobileTrailHeader } from './mobile-trail'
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

/** Cadora Mobile 单行标题: "← 项目 / 视图" with the view's icon actions. The five entries live on the 工作台
 * (the project home), so the view tabs are gone. */
export function MobileProjectBar({ view, actions }: HeaderProps) {
  const pid = useParams({ strict: false, select: params => params.pid }) ?? ''
  return (
    <div className="sticky top-0 z-30 shrink-0" data-mobile-project-head>
      <MobileTrailHeader pid={pid} testId="group-bar" title={view === 'knowledge' ? '项目规范' : PROJECT_VIEWS.find(item => item.value === view)!.label} actions={actions} />
    </div>
  )
}
