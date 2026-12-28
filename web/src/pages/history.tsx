import { Link, useParams } from '@tanstack/react-router'
import { History } from 'lucide-react'
import { MemberAvatar } from '@/components/bot/avatar'
import { ListSkeleton, QueryView } from '@/components/common'
import { EmptyState } from '@/components/patterns'
import { MobileTrailHeader } from '@/components/layout/mobile-trail'
import { ViewHeader } from '@/components/layout/view-header'
import { useAllBots, useTasks } from '@/lib/queries'
import { useIsDesktop } from '@/lib/use-desktop'
import type { Task } from '@/lib/types'

const DAY = 24 * 60 * 60 * 1000

/** Groups by when the task finished: 今天, 昨天, 本周早些时候, then by month. */
function period(at: number, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (at >= today) return '今天'
  if (at >= today - DAY) return '昨天'
  const weekStart = today - ((now.getDay() + 6) % 7) * DAY
  if (at >= weekStart) return '本周早些时候'
  const d = new Date(at)
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1} 月` : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
}

/** Cadora Mobile M20 / PC 历史任务: the project's finished and canceled tasks, newest first, by time. */
export default function HistoryPage() {
  const { pid } = useParams({ from: '/p/$pid/history' })
  const desktop = useIsDesktop('(min-width: 769px)')
  const tasks = useTasks(pid)
  const bots = useAllBots().data ?? []
  return (
    <div className="min-h-full bg-(--bg-canvas)">
      {desktop
        ? <ViewHeader icon={<History aria-hidden />} title="历史任务" testId="history-header" />
        : <MobileTrailHeader pid={pid} title="历史任务" testId="history-header" />}
      <div className="task-history">
        <QueryView query={tasks} loading={<ListSkeleton rows={4} />}
          isEmpty={data => !data?.some(task => !task.parentId && (task.state === 'done' || task.state === 'canceled'))}
          empty={<EmptyState scope="section" reason="new" title="还没有历史任务" detail="完成或取消的任务会按时间列在这里。" />}>
          {data => {
            const finished = (data ?? []).filter(task => !task.parentId && (task.state === 'done' || task.state === 'canceled'))
              .sort((a, b) => b.updatedAt - a.updatedAt)
            const groups = new Map<string, Task[]>()
            for (const task of finished) groups.set(period(task.updatedAt), [...(groups.get(period(task.updatedAt)) ?? []), task])
            const children = (id: string) => (data ?? []).filter(task => task.parentId === id)
            return [...groups].map(([label, list]) => (
              <section key={label} aria-label={label}>
                <h2>{label}</h2>
                <ul>
                  {list.map(task => {
                    const bot = bots.find(b => b.id === task.botId) ?? (task.kind === 'parent' ? bots.find(b => b.projectId === pid && b.role === 'pm') : undefined)
                    const subs = children(task.id)
                    return (
                      <li key={task.id} data-task-id={task.id}>
                        <Link to="/p/$pid/task/$tid" params={{ pid, tid: task.id }}>
                          <span className="task-history-line"><span className="task-history-id">{task.id}</span><strong>{task.title}</strong></span>
                          <span className="task-history-meta">
                            {bot && <MemberAvatar bot={bot} size={20} completed={task.state === 'done'} />}
                            <span className="truncate">{bot?.name ?? '未指派'}</span>
                            <span className="ms-auto shrink-0">{subs.length ? `${subs.filter(s => s.state === 'done').length} / ${subs.length} 个子任务` : task.state === 'done' ? '已完成' : '已取消'}</span>
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))
          }}
        </QueryView>
      </div>
    </div>
  )
}
