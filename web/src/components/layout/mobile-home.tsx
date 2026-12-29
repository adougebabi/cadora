import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronDown, Plus, Search, Settings } from 'lucide-react'
import { ProjectColumn, ProjectMark, useProjectListQuery } from './desktop-frame'
import { ErrorState, ListSkeleton } from '@/components/common'
import './mobile-frame.css'
import { readRecentProject, recentProjectStorageKey } from '@/lib/overview'
import { GlobalSearch } from './global-search'
import { EmptyState } from '@/components/patterns'

/** Cadora Mobile M01–M04: the phone's 工作台 is the current project's home. The title opens a drawer of
 *  project tiles (M02); picking one switches the home in place and remembers it for this tab. */
export function MobileProjectHome() {
  const { projects, status, retry } = useProjectListQuery()
  const [chosen, setChosen] = useState(() => readRecentProject())
  const [drawer, setDrawer] = useState(false)
  const [searching, setSearching] = useState(false)
  const pid = projects.some(p => p.id === chosen) ? chosen! : projects[0]?.id
  const index = projects.findIndex(p => p.id === pid)
  const project = projects[index]
  function choose(id: string) {
    setChosen(id)
    setDrawer(false)
    try { sessionStorage.setItem(recentProjectStorageKey, id) } catch { /* Private browsing */ }
  }
  if (status === 'pending') return <div className="m-home" aria-busy="true"><ListSkeleton rows={6} /></div>
  if (status === 'error') return <ErrorState title="项目列表没有读取成功" detail="网络恢复后重试即可。" onRetry={retry} />
  if (!projects.length) return <EmptyState scope="page" reason="new" title="还没有项目" detail="新建一个项目，让 PM 带着团队开工。"
    action={{ nativeButton: false, render: <Link to="/projects/new" />, children: '新建项目' }} />
  return (
    <div className="m-home" data-drawer={drawer || undefined}>
      <header className="m-home-head pt-safe" data-page-top-bar="mobile" data-mobile-page-header="">
        <div className="m-home-title-row">
          <button type="button" className="m-home-title" aria-expanded={drawer} aria-controls="m-project-drawer" onClick={() => setDrawer(v => !v)}>
            {project && <ProjectMark index={index} size="sm" />}
            <h1>{project?.name ?? '工作台'}</h1>
            <ChevronDown aria-hidden className="m-home-caret" />
          </button>
          <button type="button" className="iris-icon-btn" aria-label="搜索" onClick={() => setSearching(true)}><Search aria-hidden /></button>
          {pid && <Link to="/p/$pid/settings" params={{ pid }} className="iris-icon-btn" aria-label="项目设置"><Settings aria-hidden /></Link>}
        </div>
        {drawer && (
          <nav id="m-project-drawer" className="m-project-drawer" aria-label="切换项目">
            <ul>
              {projects.map((item, i) => (
                <li key={item.id}>
                  <button type="button" aria-current={item.id === pid ? 'true' : undefined} onClick={() => choose(item.id)}
                    aria-label={item.unread ? `${item.name}，有未读消息` : item.name}>
                    <span className="m-project-tile"><ProjectMark index={i} />{item.unread && <span className="frame-dot" aria-hidden />}</span>
                    <span className="truncate">{item.name}</span>
                  </button>
                </li>
              ))}
              <li><Link to="/projects/new" aria-label="新建项目"><span className="m-project-tile m-project-add"><Plus aria-hidden /></span><span>新建</span></Link></li>
            </ul>
            <span className="m-project-grip" aria-hidden />
          </nav>
        )}
      </header>
      {drawer && <button type="button" className="m-home-scrim" aria-label="收起项目" onClick={() => setDrawer(false)} />}
      {pid && <ProjectColumn key={pid} pid={pid} variant="home" />}
      <GlobalSearch open={searching} onOpenChange={setSearching} />
    </div>
  )
}
