import { Link } from '@tanstack/react-router'
import { ChevronRight, FolderGit2, Plus } from 'lucide-react'
import { Pill, QueryView } from '@/components/common'
import { Action, Card } from '@/components/patterns'
import { useAllBots, useProjects, useSpaces } from '@/lib/queries'

export function ProjectsSettings() {
  const projects = useProjects()
  const bots = useAllBots()
  const spaces = useSpaces()

  return (
    <section aria-labelledby="connected-projects" className="space-y-(--ui-space-16)">
      <div className="flex flex-wrap items-center justify-between gap-(--ui-space-12)">
        <div>
          <h2 id="connected-projects" className="font-semibold">已接入项目</h2>
          <p className="mt-1 text-xs text-muted-foreground">Cadora 管理的项目及接入状态</p>
        </div>
        <Action nativeButton={false} render={<Link role="link" to="/projects/new" />}>
          <Plus />接入新项目
        </Action>
      </div>
      <QueryView query={projects} empty={<p className="text-sm text-muted-foreground">还没有项目，通过「接入新项目」添加仓库</p>}>
        {list => (
          <QueryView query={bots} isEmpty={() => false} empty={null}>
            {allBots => (
              <QueryView query={spaces} isEmpty={() => false} empty={null}>
                {allSpaces => (
                  <ul className="space-y-(--ui-space-12)">
                    {list.map(project => {
                      const connected = allSpaces.filter(space =>
                        space.projects.includes(project.id)
                        || project.settings?.devSpaces?.includes(space.id)
                        || project.settings?.verifySpaces?.includes(space.id),
                      )
                      const team = allBots.filter(bot => bot.projectId === project.id && !bot.deleted)
                      const running = connected.some(space => space.running?.some(run => run.projectId === project.id))
                        || team.some(bot => bot.enabled && bot.status === 'working')
                      return (
                        <li key={project.id}>
                          <Card width="wide" className="flex-row! flex-wrap items-center justify-between gap-(--ui-space-8)!">
                            <div className="min-w-0 flex-1 basis-52">
                              <div className="flex flex-wrap items-center gap-(--ui-space-8)">
                                <FolderGit2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                                <h3 className="max-w-full font-semibold text-foreground">{project.name}</h3>
                                <Pill tone={connected.length && running ? 'success' : 'neutral'}>
                                  {!connected.length ? '未接入' : running ? '运行中' : '空闲'}
                                </Pill>
                              </div>
                              {project.repo && <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">{project.repo}</p>}
                              <p className="mt-1 text-xs text-muted-foreground tabular-nums">{team.length} 个 Bot · {connected.length} 个空间</p>
                            </div>
                            <Action variant="ghost" nativeButton={false} render={<Link role="link" to="/p/$pid/settings" params={{ pid: project.id }} />}
                              aria-label={`进入项目设置 · ${project.name}`}
                              className="ms-auto">
                              进入项目设置<ChevronRight aria-hidden />
                            </Action>
                          </Card>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </QueryView>
            )}
          </QueryView>
        )}
      </QueryView>
    </section>
  )
}
