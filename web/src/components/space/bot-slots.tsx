import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { projectSlots } from '@/lib/slots'
import type { Bot, Space } from '@/lib/types'
import { MemberAvatar } from '@/components/bot/avatar'
import { EngineLimit } from '@/components/engine-limit'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function BotSlots(props: BotSlotsProps) {
  return <SlotPanel key={props.pid} {...props} />
}

function SlotPanel({ spaces, bots, pid, title, updatedAt }: BotSlotsProps) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const { t } = useTranslation()
  const storageKey = `cadora:bot-slots:${pid}`
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === 'true'
    } catch {
      return false
    }
  })
  const limited = rows?.some(row => row.engine?.state === 'limited')

  function toggle() {
    setExpanded(!expanded)
    try {
      localStorage.setItem(storageKey, String(!expanded))
    } catch {
      // Storage may be unavailable in private browsing.
    }
  }

  return (
    <section aria-label="Bot 槽位" className="@container rounded-2xl bg-card text-[13px] tabular-nums">
      <h3>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={toggle}
          className="flex min-h-11 w-full cursor-pointer items-center gap-1.5 rounded-2xl px-3 py-3 text-left select-none focus-visible:ring-2 focus-visible:ring-ring @sm:gap-2 @sm:px-4"
        >
          <span className="min-w-0 truncate text-sm font-medium">{title ?? 'Bot 槽位'}</span>
          {expanded ? (
            <span className="mr-auto hidden text-xs text-muted-foreground @sm:inline">每 3 秒更新</span>
          ) : <span className="text-muted-foreground">·</span>}
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {expanded && <span className={running ? 'size-2 rounded-full bg-info' : 'size-2 rounded-full bg-muted-foreground/40'} />}
            运行中 {running ?? '未知'}
          </span>
          {!expanded && <span className="text-muted-foreground">·</span>}
          <span className="shrink-0 text-muted-foreground">排队 {queued ?? '未知'}</span>
          {!expanded && limited && <span className="shrink-0 text-xs text-warning">额度受限</span>}
          <ChevronDown aria-hidden className={expanded ? 'ml-auto size-4 shrink-0 rotate-180 text-muted-foreground @sm:ml-0' : 'ml-auto size-4 shrink-0 text-muted-foreground'} />
        </button>
      </h3>
      {expanded && (
        <ul className="px-4 pb-3 grid grid-cols-2 gap-x-3 gap-y-3 @2xl:grid-cols-4">
          {rows?.map(({ bot, space, used, queued, engine }) => (
            <li key={bot.id} className="min-w-0">
              <div className="flex min-h-7 flex-wrap items-center gap-x-1.5">
                <MemberAvatar bot={bot} size={24} />
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{bot.name}</span>
                <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-xs leading-5 text-muted-foreground">
                <span>槽位 <strong className="font-medium text-foreground">{used ?? '未知'}/{bot.slotLimit ?? '未知'}</strong></span>
                <span>排队 {queued ?? '未知'}</span>
              </div>
              {space && engine?.state === 'limited' && (
                <div className="mt-1 text-xs">
                  <div className="flex flex-wrap items-center gap-x-2 text-warning">
                    <span>额度受限</span>
                    <Dialog>
                      <DialogTrigger className="relative py-1 font-medium text-primary hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 focus-visible:ring-2 focus-visible:ring-ring" aria-label={bot.name + ' 解除额度限制'}>
                        解除限制
                      </DialogTrigger>
                      <DialogContent>
                        <DialogTitle>{bot.name} · 额度受限</DialogTitle>
                        <dl className="text-sm"><EngineLimit engine={engine} spaceId={space.id} spaceName={space.name} /></dl>
                      </DialogContent>
                    </Dialog>
                  </div>
                  <p className="text-muted-foreground">{engine.until && engine.until > updatedAt ? new Date(engine.until).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 预计恢复' : '恢复时间未知'}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type BotSlotsProps = {
  spaces?: Space[]
  bots?: Bot[]
  pid: string
  title?: string
  updatedAt: number
}
