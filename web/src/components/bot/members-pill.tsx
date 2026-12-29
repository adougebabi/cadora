import { ChevronRight } from 'lucide-react'
import type { Bot, Task } from '@/lib/types'
import { memberActivity } from '@/lib/member-activity'
import { MemberAvatar } from './avatar'

/**
 * Cadora Iris 「查看成员与动态」: who is working right now, as up to three overlapping avatars and one line.
 * Opens the members panel; shown above the group composer and under 团队动态 on the workbench.
 */
export function MembersPill({ team, tasks, onClick }: { team: Bot[]; tasks?: Task[]; onClick: () => void }) {
  const members = team.filter(bot => !bot.deleted && bot.enabled)
  const working = memberActivity(members, tasks).filter(entry => entry.group === 'working').map(entry => entry.bot)
  const shown = (working.length ? working : members).slice(0, 3)
  const label = working.length ? `${working.length} 位成员正在工作` : `${members.length} 位成员，暂无人工作`
  return (
    <button type="button" data-members-activity onClick={onClick} aria-label={`查看成员与动态 · ${label}`}
      className="inline-flex h-(--ui-control-h-icon) items-center gap-(--ui-space-10) rounded-full ps-2.5 pe-2 text-(length:--ui-text-3) leading-4 text-(--iris-muted) outline-offset-2 hover:text-(--ui-ink-1) focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
      {shown.length > 0 && (
        <span aria-hidden className="flex -space-x-(--ui-space-6) [&>*]:rounded-full [&>*]:ring-2 [&>*]:ring-(--ui-surface-1)">
          {shown.map(bot => <MemberAvatar key={bot.id} bot={bot} size={21} still />)}
        </span>
      )}
      <span>{label}</span>
      <ChevronRight aria-hidden className="-ms-(--ui-space-4) size-(--ui-icon-sm)" />
    </button>
  )
}
