import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { ArrowLeftToLine } from 'lucide-react'
import { ProjectMark, useProjectList } from './desktop-frame'
import './mobile-frame.css'

/** Cadora Mobile 单行标题: back to where he came from, the project tile and name, "/", the view; icon actions.
 *  Every project page on a phone uses it, so the project stays visible wherever he is. */
export function MobileTrailHeader({ pid, title, actions, back = 'home', testId, leading }: {
  pid: string
  title: ReactNode
  actions?: ReactNode
  /** 'home' returns to the 工作台 (the project home); 'previous' goes back one step. */
  back?: 'home' | 'previous'
  testId?: string
  /** Replaces the project tile, e.g. the PM's avatar on the PM chat. */
  leading?: ReactNode
}) {
  const router = useRouter()
  const projects = useProjectList()
  const index = projects.findIndex(p => p.id === pid)
  const name = projects[index]?.name ?? pid
  const goBack = () => back === 'previous' && router.history.canGoBack() ? router.history.back() : void router.navigate({ to: '/' })
  return (
    <header className="m-trail mobile-compact-header pt-safe" data-testid={testId} data-page-top-bar="mobile" data-mobile-page-header="">
      <button type="button" className="iris-icon-btn" aria-label={back === 'previous' ? '返回' : '返回工作台'} onClick={goBack}>
        <ArrowLeftToLine aria-hidden />
      </button>
      <span className="m-trail-project" data-mobile-header-leading="">{leading ?? (index >= 0 && <ProjectMark index={index} size="sm" />)}<span className="truncate">{name}</span></span>
      <span aria-hidden className="m-trail-sep">/</span>
      <h1 className="m-trail-title" data-mobile-header-title="">{title}</h1>
      {actions && <div className="m-trail-actions" data-page-top-bar-action="">{actions}</div>}
    </header>
  )
}
