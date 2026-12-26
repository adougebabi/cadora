import { ChevronRight } from 'lucide-react'
import type { Bot } from '@/lib/types'
import { MemberAvatar } from './avatar'

/**
 * Cadora Iris 「查看成员与动态」: who is working right now, as up to three overlapping avatars and one line.
 * Opens the members panel; shown above the group composer and under 团队动态 on the workbench.
 */
export function MembersPill({ team, onClick }: { team: Bot[]; onClick: () => void }) {
  const members = team.filter(bot => !bot.deleted && bot.enabled)
  const working = members.filter(bot => bot.status === 'working')
  const shown = (working.length ? working : members).slice(0, 3)
  const label = working.length ? `${working.length} 位成员正在工作` : `${members.length} 位成员，暂无人工作`
  return (
    <button type="button" data-members-activity onClick={onClick} aria-label={`查看成员与动态 · ${label}`}
      className="inline-flex min-h-(--ui-control-h-touch) items-center gap-(--ui-space-8) rounded-(--ui-radius-pill) border border-(--ui-border-card) bg-(--ui-surface-2) py-(--ui-space-4) ps-(--ui-space-8) pe-(--ui-space-12) text-(length:--ui-text-3) text-(--ui-ink-3) shadow-(--ui-shadow-card) outline-offset-2 hover:text-(--ui-ink-1) focus-visible:outline-2 focus-visible:outline-(--ui-focus) lg:pointer-fine:min-h-(--ui-control-h-compact)">
      {shown.length > 0 && (
        <span aria-hidden className="flex -space-x-(--ui-space-4) [&>*]:rounded-(--ui-radius-pill) [&>*]:ring-2 [&>*]:ring-(--ui-surface-2)">
          {shown.map(bot => <MemberAvatar key={bot.id} bot={bot} size={20} still />)}
        </span>
      )}
      <span>{label}</span>
      <ChevronRight aria-hidden className="size-(--ui-space-16)" />
    </button>
  )
}
