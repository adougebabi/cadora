import { Navigate } from '@tanstack/react-router'
import { ConversationList } from '@/components/layout'
import { useIsDesktop } from '@/lib/use-desktop'
import { ListSkeleton, EmptyState, ErrorState } from '@/components/common'
import { useProjects } from '@/lib/queries'

export default function HomePage() {
  const desktop = useIsDesktop()
  const projects = useProjects(desktop)
  if (!desktop) return <div className="h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]"><ConversationList /></div>
  if (projects.isPending) return <ListSkeleton rows={4} />
  if (projects.isError) return <ErrorState onRetry={() => projects.refetch()} />
  const project = projects.data[0]
  if (!project) return <EmptyState title="还没有项目" detail="在侧栏点击加号新建项目" />
  return <Navigate to="/p/$pid/group" params={{ pid: project.id }} search={{ tab: 'board' }} replace />
}
