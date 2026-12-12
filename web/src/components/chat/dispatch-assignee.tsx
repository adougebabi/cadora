import { ArrowRight } from 'lucide-react'
import { BotAvatar } from '@/components/bot/avatar'
import type { Bot } from '@/lib/types'
import { useUi } from '@/store/ui'

export function DispatchAssignee({ bot, fallback }: { bot?: Bot; fallback: string }) {
  const openBot = useUi(s => s.openBot)
  return (
    <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <ArrowRight className="size-4 shrink-0" aria-hidden />
      <span className="shrink-0">指派至:</span>
      {bot ? (
        <button type="button" onClick={() => openBot(bot.id)} className="relative inline-flex min-w-0 items-center gap-1 rounded-sm text-start outline-none after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:min-w-11 after:-translate-y-1/2 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <BotAvatar role={bot.role} {...bot.avatar} mood={bot.status} size={16} />
          <span className="[overflow-wrap:anywhere]">{bot.name}</span>
        </button>
      ) : <span className="[overflow-wrap:anywhere]">{fallback || '未指派'}</span>}
    </div>
  )
}
