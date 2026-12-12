import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { Task } from '@/lib/types'

export function ParentTaskLink({ task }: { task: Task }) {
  const { t } = useTranslation()
  if (!task.parentId) return null
  return (
    <Link
      to="/p/$pid/task/$tid"
      params={{ pid: task.projectId, tid: task.parentId }}
      className="group inline-flex min-h-11 w-fit max-w-full items-center rounded-lg px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="truncate rounded-md bg-muted px-2 py-1 text-xs text-foreground tabular-nums transition-colors group-hover:bg-accent group-hover:underline group-active:bg-accent">
        {t('subtask.belongsTo', { id: task.parentId })}
      </span>
    </Link>
  )
}
