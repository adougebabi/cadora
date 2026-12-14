import { useTranslation } from 'react-i18next'
import { projectSlots } from '@/lib/slots'
import type { Bot, Space } from '@/lib/types'
import { MemberAvatar } from '@/components/bot/avatar'
import { EngineLimit } from '@/components/engine-limit'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function BotSlots({ spaces, bots, pid, title, updatedAt }: {
  spaces?: Space[]
  bots?: Bot[]
  pid: string
  title?: string
  updatedAt: number
}) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const { t } = useTranslation()
  return (
    <section aria-label="Bot 槽位" className="@container rounded-2xl bg-card px-4 py-3 text-[13px] tabular-nums">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="min-w-0 grow max-sm:basis-full text-sm font-medium [overflow-wrap:anywhere]">{title ?? 'Bot 槽位'}<span className="ms-2 inline-block text-xs font-normal text-muted-foreground">每 3 秒更新</span></h3>
        <span className="inline-flex items-center gap-1.5">
          <span className={running ? 'size-2 rounded-full bg-info' : 'size-2 rounded-full bg-muted-foreground/40'} />
          运行中 {running ?? '未知'}
        </span>
        <span className="text-muted-foreground">排队 {queued ?? '未知'}</span>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3 @2xl:grid-cols-4">
        {rows?.map(({ bot, space, used, slotLimit, queued, engine, limited, until }) => (
          <li key={bot.id} className="min-w-0">
            <div className="flex min-h-7 flex-wrap items-center gap-x-1.5">
              <MemberAvatar bot={bot} size={24} />
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{bot.name}</span>
              <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-xs leading-5 text-muted-foreground">
              <span>槽位 <strong className="font-medium text-foreground">{used ?? '未知'}/{slotLimit ?? '未知'}</strong></span>
              <span>排队 {queued ?? '未知'}</span>
            </div>
            {limited && (
              <div className="mt-1 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 text-warning">
                  <span>额度受限</span>
                  {space && engine && (
                    <Dialog>
                      <DialogTrigger className="relative py-1 font-medium text-primary hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 focus-visible:ring-2 focus-visible:ring-ring" aria-label={bot.name + ' 解除额度限制'}>
                        解除限制
                      </DialogTrigger>
                      <DialogContent>
                        <DialogTitle>{bot.name} · 额度受限</DialogTitle>
                        <dl className="text-sm"><EngineLimit engine={engine} spaceId={space.id} spaceName={space.name} /></dl>
                      </DialogContent>
                    </Dialog>
                  )}
                </div>
                <p className="text-muted-foreground">{until && until > updatedAt ? new Date(until).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 预计恢复' : '恢复时间未知'}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
