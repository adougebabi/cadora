import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Boxes, GitBranch, GitMerge, MessageSquareWarning, Plus, Server, Settings, SlidersHorizontal, UsersRound, Zap, type LucideIcon } from 'lucide-react'
import { useProjects } from '@/lib/queries'
import { useSettingsProject } from './settings-scope'

export type AdminPlace =
  | { scope: 'global'; item: 'general' | 'engines' | 'model-tiers' | 'projects' }
  | { scope: 'project'; item: 'members' | 'workflow' | 'repository' | 'quota' | 'feedback'; projectId: string }
  | { scope: 'spaces'; item: 'overview' | 'join' }

const row = 'flex h-(--ui-control-h) items-center gap-4 rounded-xl px-3.5 text-(length:--ui-text-chat) leading-[23px] text-(--ui-ink-2) outline-offset-[-2px] hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus) aria-[current=page]:bg-(--ui-user-bubble) aria-[current=page]:font-bold aria-[current=page]:text-(--ui-primary-ink) [&_svg]:size-(--ui-icon-md) [&_svg]:shrink-0 [&_svg]:stroke-[1.75]'

function Group({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="grid">
      <h2 className="truncate px-(--ui-space-12) pt-2 pb-(--ui-space-16) text-(length:--ui-text-detail) leading-5 font-medium whitespace-pre text-(--iris-muted)">{title}</h2>
      <ul className="grid gap-1.5">{children}</ul>
    </div>
  )
}


/**
 * The admin directory (Cadora Iris 管理目录): 设置、项目设置和空间 as one list on wide screens, so the three
 * scopes read as one place. Below the wide breakpoint the pages keep their tabs and the 切换 menu.
 */
export function AdminDirectory({ place }: { place: AdminPlace }) {
  const projects = useProjects()
  const fallback = useSettingsProject()
  const pid = place.scope === 'project' ? place.projectId : fallback
  const projectName = projects.data?.find(project => project.id === pid)?.name ?? pid
  const at = (scope: AdminPlace['scope'], item: string) => place.scope === scope && place.item === item ? 'page' as const : undefined
  const global: { item: Extract<AdminPlace, { scope: 'global' }>['item']; label: string; icon: LucideIcon }[] = [
    { item: 'general', label: '通用与外观', icon: Settings },
    { item: 'engines', label: '引擎', icon: Server },
    { item: 'model-tiers', label: '模型档位', icon: SlidersHorizontal },
    { item: 'projects', label: '项目', icon: Boxes },
  ]
  const project: { item: Extract<AdminPlace, { scope: 'project' }>['item']; label: string; icon: LucideIcon }[] = [
    { item: 'members', label: '成员与 Bot', icon: UsersRound },
    { item: 'workflow', label: '流程与策略', icon: GitMerge },
    { item: 'repository', label: '仓库与接入', icon: GitBranch },
    { item: 'quota', label: '额度与用量', icon: Zap },
    { item: 'feedback', label: '问题反馈', icon: MessageSquareWarning },
  ]
  return (
    <nav aria-label="管理目录" data-admin-directory
      className="sticky top-[23px] grid min-h-[calc(100dvh-158px)] content-start gap-9 self-start rounded-(--ui-radius-card-lg) border border-(--iris-admin-border) bg-card px-3.5 pt-4 pb-4">
      <Group title="个人与全局">
        {global.map(({ item, label, icon: Icon }) => (
          <li key={item}>
            <Link to="/settings" search={{ section: item === 'general' ? undefined : item }} activeOptions={{ exact: true }} aria-current={at('global', item)} className={row}><Icon aria-hidden />{label}</Link>
          </li>
        ))}
      </Group>
      {pid && (
        <Group title={<>项目设置   /   <span title={projectName}>{projectName}</span></>}>
          {project.map(({ item, label, icon: Icon }) => (
            <li key={item}>
              <Link to="/p/$pid/settings" params={{ pid }} search={{ tab: item === 'members' ? undefined : item }} activeOptions={{ exact: true }} aria-current={at('project', item)} className={row}><Icon aria-hidden />{label}</Link>
            </li>
          ))}
        </Group>
      )}
      <Group title="空间">
        <li><Link to="/spaces" search={{}} activeOptions={{ exact: true }} aria-current={at('spaces', 'overview')} className={row}><Server aria-hidden />空间概况</Link></li>
        <li><Link to="/spaces" search={{ join: true }} activeOptions={{ exact: true }} aria-current={at('spaces', 'join')} className={row}><Plus aria-hidden />接入空间</Link></li>
      </Group>
    </nav>
  )
}

/**
 * Wide screens: directory card + one content card. Cards the content brings along lie flat inside the panel
 * (one surface, no card in a card); below xl the children render as before.
 */
export function AdminShell({ place, wide, children }: { place: AdminPlace; wide: boolean; children: ReactNode }) {
  if (!wide) return <>{children}</>
  return (
    <div className="grid grid-cols-[279px_minmax(0,735px)] items-start gap-(--ui-space-32) px-3 pt-(--ui-space-24) pb-(--ui-space-48)">
      <AdminDirectory place={place} />
      <div data-admin-panel className="admin-panel min-h-[calc(100dvh-158px)] min-w-0 rounded-(--ui-radius-card-lg) border border-(--iris-admin-border) bg-card px-(--ui-space-32) pt-(--ui-space-36) pb-8">
        {children}
      </div>
    </div>
  )
}
