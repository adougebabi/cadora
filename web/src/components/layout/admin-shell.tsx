import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Boxes, GitBranch, GitMerge, Plus, Server, Settings, SlidersHorizontal, UsersRound, Zap, type LucideIcon } from 'lucide-react'
import { useProjects } from '@/lib/queries'
import { useSettingsProject } from './settings-scope'

export type AdminPlace =
  | { scope: 'global'; item: 'general' | 'engines' | 'model-tiers' | 'projects' }
  | { scope: 'project'; item: 'members' | 'workflow' | 'repository' | 'quota'; projectId: string }
  | { scope: 'spaces'; item: 'overview' | 'join' }

const row = 'flex min-h-(--ui-control-h-touch) items-center gap-(--ui-space-12) rounded-(--ui-radius-inset) px-(--ui-space-12) text-(length:--ui-text-chat) text-muted-foreground outline-offset-[-2px] hover:bg-(--press-bg-subtle) focus-visible:outline-2 focus-visible:outline-(--ui-focus) aria-[current=page]:bg-(--ui-user-bubble) aria-[current=page]:font-semibold aria-[current=page]:text-(--ui-primary-ink) [&_svg]:size-(--ui-space-16) [&_svg]:shrink-0'

function Group({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-(--ui-space-4)">
      <h2 className="truncate px-(--ui-space-12) pb-(--ui-space-4) text-(length:--ui-text-detail) font-medium text-(--ui-ink-3)">{title}</h2>
      <ul className="grid gap-(--ui-space-4)">{children}</ul>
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
  ]
  return (
    <nav aria-label="管理目录" data-admin-directory
      className="sticky top-(--ui-space-20) grid content-start gap-(--ui-space-24) self-start rounded-(--ui-radius-card) border border-(--ui-border-card) bg-card p-(--ui-space-12) shadow-(--ui-shadow-card)">
      <Group title="个人与全局">
        {global.map(({ item, label, icon: Icon }) => (
          <li key={item}>
            <Link to="/settings" search={{ section: item === 'general' ? undefined : item }} activeOptions={{ exact: true }} aria-current={at('global', item)} className={row}><Icon aria-hidden />{label}</Link>
          </li>
        ))}
      </Group>
      {pid && (
        <Group title={<>项目设置 · <span title={projectName}>{projectName}</span></>}>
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
    <div className="grid grid-cols-[var(--ui-admin-nav-w)_minmax(0,1fr)] items-start gap-(--ui-space-12) p-(--ui-space-12)">
      <AdminDirectory place={place} />
      <div data-admin-panel className="admin-panel min-w-0 rounded-(--ui-radius-card) border border-(--ui-border-card) bg-card px-(--ui-space-24) py-(--ui-space-20) shadow-(--ui-shadow-card)">
        {children}
      </div>
    </div>
  )
}
