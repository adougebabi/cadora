import { useContext } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CurrentProject, readRecentProject } from '@/lib/overview'
import { useProjects } from '@/lib/queries'

export type SettingsScope = 'global' | 'project' | 'spaces'

/**
 * 设置、项目设置和空间是「设置」一级页的三个范围（ui-spec.md §2）。页头右侧的「切换」在三者之间跳转，
 * 项目设置跟随当前项目；还没有项目时写明原因，不无声置灰（U-44）。
 */
/** The project 项目设置 follows: the current one, else the last visited, else the first. */
export function useSettingsProject(projectId?: string) {
  const context = useContext(CurrentProject)
  const projects = useProjects()
  return projectId ?? context ?? readRecentProject() ?? projects.data?.[0]?.id
}

export function SettingsScopeSwitch({ scope, projectId }: { scope: SettingsScope; projectId?: string }) {
  const navigate = useNavigate()
  const projects = useProjects()
  const pid = useSettingsProject(projectId)
  const project = projects.data?.find(item => item.id === pid)
  const projectLabel = project?.name ?? pid

  function go(next: unknown) {
    if (next === scope) return
    if (next === 'global') void navigate({ to: '/settings' })
    else if (next === 'spaces') void navigate({ to: '/spaces' })
    else if (next === 'project' && pid) void navigate({ to: '/p/$pid/settings', params: { pid } })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" data-settings-scope aria-label="切换设置范围" className="inline-flex h-(--ui-control-h) max-[769px]:min-h-(--ui-control-h-touch) items-center gap-(--ui-space-6) rounded-(--ui-radius-control) bg-(--ui-surface-3) ps-3.5 pe-3 text-(length:--ui-text-2) font-medium text-(--ui-ink-2)" />}>
        切换<ChevronDown aria-hidden className="transition-transform duration-(--ui-motion-enter) ease-(--ui-motion-standard) size-(--ui-icon-sm) in-aria-expanded:rotate-180 motion-reduce:transition-none" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 p-(--ui-space-4)">
        <DropdownMenuRadioGroup value={scope} onValueChange={go}>
          <DropdownMenuRadioItem value="global" closeOnClick className="min-h-(--ui-control-h-touch) flex-col items-start justify-center gap-0">
            <span>设置</span>
            <span className="text-(length:--ui-text-3) text-muted-foreground">个人偏好与全局配置</span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="project" closeOnClick disabled={!pid} className="min-h-(--ui-control-h-touch) flex-col items-start justify-center gap-0">
            <span>项目设置</span>
            <span className="max-w-full truncate text-(length:--ui-text-3) text-muted-foreground">{pid ? projectLabel : '还没有接入项目'}</span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="spaces" closeOnClick className="min-h-(--ui-control-h-touch) flex-col items-start justify-center gap-0">
            <span>空间</span>
            <span className="text-(length:--ui-text-3) text-muted-foreground">全部项目的空间与槽位</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
