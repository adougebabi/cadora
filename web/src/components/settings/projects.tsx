import { Link } from '@tanstack/react-router'
import { FolderGit2, Plus, Server } from 'lucide-react'
import { QueryView } from '@/components/common'
import { Action, DirectoryRow, PanelSection } from '@/components/patterns'
import { useAllBots, useProjects, useSpaces } from '@/lib/queries'

export function ProjectsSettings() {
  const projects = useProjects()
  const bots = useAllBots()
  const spaces = useSpaces()

  return (
    <div className="grid gap-(--ui-space-24)">
      <QueryView query={projects} empty={<p className="text-sm text-muted-foreground">还没有项目，通过「接入新项目」添加仓库</p>}>
        {list => (
          <PanelSection aria-labelledby="connected-projects" title={<span id="connected-projects">已接入的项目</span>}
            end={<span className="text-(--ui-primary-ink)">共 {list.length} 个</span>}>
            <ul>
              {list.map(project => {
                const connected = (spaces.data ?? []).filter(space =>
                  space.projects.includes(project.id)
                  || project.settings?.devSpaces?.includes(space.id)
                  || project.settings?.verifySpaces?.includes(space.id),
                )
                const team = (bots.data ?? []).filter(bot => bot.projectId === project.id && !bot.deleted)
                const running = connected.some(space => space.running?.some(run => run.projectId === project.id))
                  || team.some(bot => bot.enabled && bot.status === 'working')
                const unset = !team.length
                const known = !!spaces.data && !!bots.data
                return (
                  <li key={project.id}>
                    <DirectoryRow icon={<FolderGit2 />} title={project.name}
                      aria-label={`进入项目设置 · ${project.name}`}
                      render={<Link role="link" to="/p/$pid/settings" params={{ pid: project.id }} />}
                      detail={<span className="tabular-nums">{!known ? '正在读取…' : unset ? '还未添加成员' : `${team.length} 个 Bot · ${connected.length} 个空间`}</span>}
                      end={known && <span className={unset || !connected.length ? 'text-(--ui-warning-ink)' : running ? undefined : 'font-normal text-(--ui-ink-3)'}>
                        {unset ? '待设置' : !connected.length ? '未接入' : running ? '运行中' : '空闲'}
                      </span>} />
                  </li>
                )
              })}
            </ul>
          </PanelSection>
        )}
      </QueryView>
      <PanelSection title="空间管理">
        <ul>
          <li>
            <DirectoryRow icon={<Server />} title="空间与接入命令" detail="查看机器状态和并行额度" render={<Link role="link" to="/spaces" search={{}} />} />
          </li>
        </ul>
      </PanelSection>
      <Action nativeButton={false} className="justify-self-end" render={<Link role="link" to="/projects/new" />}>
        <Plus />接入新项目
      </Action>
    </div>
  )
}
