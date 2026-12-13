import { ChevronRight } from 'lucide-react'
import { projectRuns } from '@/lib/slots'
import type { Bot, Space } from '@/lib/types'
import { MemberAvatar } from '@/components/bot/avatar'
import { EngineLimit } from '@/components/engine-limit'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function BotSlots({ spaces, bots, pid, title }: {
  spaces?: Space[]
  bots?: Bot[]
  pid: string
  title?: string
}) {
  const runs = projectRuns(spaces, pid)
  const team = bots?.filter(b => b.projectId === pid && !b.deleted && b.role !== 'pm' && (b.enabled || runs?.some(r => r.botId === b.id)))
  const rows = team?.map(bot => {
    const space = spaces?.find(s => s.id === bot.spaceId)
    const engine = space?.engines.find(e => e.name === bot.engine)
    const used = runs?.every(r => r.botId) ? runs.filter(r => r.botId === bot.id).length : undefined
    return { bot, used, space, engine, queued: space?.queuedByBot?.[bot.id] }
  })
  const queue = rows?.length && rows.every(r => r.queued != null) ? rows.reduce((n,r) => n + r.queued!, 0) : undefined
  return (
    <section aria-label="Bot 槽位" className="@container rounded-2xl bg-card px-4 py-3 text-[13px] tabular-nums">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="min-w-0 grow basis-28 text-sm font-medium [overflow-wrap:anywhere]">{title ?? 'Bot 槽位'}</h3>
        <span className="inline-flex items-center gap-1.5">
          <span className={runs?.length ? 'size-2 rounded-full bg-info' : 'size-2 rounded-full bg-muted-foreground/40'} />
          运行中 {runs?.length ?? '未知'}
        </span>
        <span className="text-muted-foreground">排队 {queue ?? '未知'}</span>
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 @lg:grid-cols-3 @2xl:grid-cols-4">
        {rows?.map(({ bot, space, used, queued, engine }) => (
          <li key={bot.id} className="min-w-0">
            <div className="flex min-h-7 flex-wrap items-center gap-x-1.5">
              <MemberAvatar bot={bot} size={22} />
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{bot.name}</span>
              {space && engine?.state === 'limited' && (
                <Dialog>
                  <DialogTrigger className="relative inline-flex items-center rounded-full bg-warning/10 px-1.5 py-0.5 text-xs text-warning after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 focus-visible:ring-2 focus-visible:ring-ring" aria-label={bot.name + ' 额度受限，查看并解除额度限制'}>
                    额度受限<ChevronRight className="size-3" aria-hidden />
                  </DialogTrigger>
                  <DialogContent>
                    <DialogTitle>{bot.name} · 额度受限</DialogTitle>
                    <dl className="text-sm"><EngineLimit engine={engine} spaceId={space.id} spaceName={space.name} /></dl>
                  </DialogContent>
                </Dialog>
              )}
            </div>
            <div className="flex flex-wrap gap-x-3 ps-7 text-xs leading-5 text-muted-foreground">
              <span>占用 {used ?? '未知'} 槽</span><span>排队 {queued ?? '未知'}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
