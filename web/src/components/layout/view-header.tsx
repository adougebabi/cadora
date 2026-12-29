import type { ReactNode } from 'react'
import { PanelLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFrame } from './desktop-frame'
import { setViewHeaderSlot } from './view-header-slot'

/** Folds / unfolds the project column (Cadora Channels G06); absent on pages without one. */
export function FrameToggle() {
  const frame = useFrame()
  if (!frame?.hasProjectColumn) return null
  const label = frame.collapsed ? '展开项目导航' : '收起项目导航'
  return (
    <button type="button" className="frame-view-toggle" aria-label={`${label} ⌥[`} aria-expanded={!frame.collapsed} data-key="BracketLeft" title={label} onClick={frame.toggle}>
      <PanelLeft aria-hidden />
    </button>
  )
}

/** Cadora Channels 当前视图标题: 48px, one row; every PC page header renders through it. */
export function ViewHeader({ icon, title, accessibleSuffix, heading, leading, status, actions, testId, className }: {
  icon?: ReactNode
  title: string
  /** Read after the title by screen readers (the project name). */
  accessibleSuffix?: string
  /** Visible heading in place of the title. */
  heading?: ReactNode
  leading?: ReactNode
  status?: ReactNode
  actions?: ReactNode
  testId?: string
  className?: string
}) {
  return (
    <header data-testid={testId} data-page-header="desktop" data-page-top-bar="desktop" data-view-header=""
      className={cn('frame-view-header sticky top-0 z-20', className)}>
      <FrameToggle />
      {leading}
      {icon && <span className="frame-view-icon">{icon}</span>}
      <h1 className="frame-view-title" title={title}>{heading ?? title}{(accessibleSuffix || heading) && <span className="sr-only"> · {heading ? title : accessibleSuffix}</span>}</h1>
      {status && <div className="frame-view-status">{status}</div>}
      <div className="frame-view-tools" ref={setViewHeaderSlot} />
      {actions && <div className="frame-view-actions" data-page-top-bar-action="">{actions}</div>}
    </header>
  )
}
