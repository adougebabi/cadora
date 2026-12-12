import { NavigationMenu } from '@/components/layout/menu'
import { Navigate } from '@tanstack/react-router'
import { ListSkeleton, EmptyState, ErrorState } from '@/components/common'
import { useProjects } from '@/lib/queries'

export default function HomePage() {
  const projects = useProjects()
  if (projects.isPending) return <ListSkeleton rows={4} />
  if (projects.isError && projects.data === undefined) return <ErrorState onRetry={() => projects.refetch()} />
  const project = projects.data?.[0]
  if (!project) return <><NavigationMenu /><EmptyState title="还没有项目" detail="在侧栏点击加号新建项目" /></>
  return <Navigate to="/p/$pid/group" params={{ pid: project.id }} search={{ tab: 'board' }} replace />
}
