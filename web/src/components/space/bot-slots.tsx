import { useState } from 'react'
import { useProjects } from '@/lib/queries'
import { ChevronDown, GitMerge } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { projectSlots } from '@/lib/slots'
import { formatBeijingTime } from '@/lib/wait-reason'
import type { Bot, Space } from '@/lib/types'
import { MemberAvatar } from '@/components/bot/avatar'
import { EngineLimit } from '@/components/engine-limit'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

export function BotSlots(props: BotSlotsProps) {
  return <SlotPanel key={props.pid} {...props} />
}

function SlotPanel({ spaces, bots, pid, title, updatedAt, boardLayout }: BotSlotsProps) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const storageKey = `cadora:bot-slots:${pid}`
  const [expanded, setExpanded] = useExpansion(storageKey, boardLayout === 'desktop')
  const limited = rows?.some(row => row.limited)
  const toggle = () => setExpanded(!expanded)

  return (
    <section aria-label={boardLayout ? '看板槽位' : 'Bot 槽位'} className="@container rounded-2xl bg-card text-[13px] tabular-nums">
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
      {expanded && <SlotRows rows={rows} updatedAt={updatedAt} />}
      {boardLayout && <MergeSlots pid={pid} spaces={spaces} />}
    </section>
  )
}

function MergeSlots({ pid, spaces }: Pick<BotSlotsProps, 'pid' | 'spaces'>) {
  const spaceId = useProjects().data?.find(project => project.id === pid)?.mergeSpaceId
  const merge = spaces?.find(space => space.id === spaceId && space.state === 'online')?.mergeSlots
  const usage = merge?.used == null || merge.limit == null ? '未知' : `${merge.used}/${merge.limit}`
  return (
    <div className="mx-3 flex min-h-11 flex-wrap items-center gap-x-3 border-t py-2 @sm:mx-4 @sm:gap-x-5">
      <span className="inline-flex items-center gap-1.5 text-sm font-medium">
        <GitMerge aria-hidden className="size-4 text-muted-foreground" />合并槽位
      </span>
      <span className="text-muted-foreground">占用 <span className="text-foreground">{usage}</span></span>
      <span className="text-muted-foreground">排队合并 {merge?.queued ?? '未知'}</span>
    </div>
  )
}

function useExpansion(storageKey: string, defaultExpanded = false) {
  const [expanded, setExpanded] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      return saved === null ? defaultExpanded : saved === 'true'
    } catch {
      return defaultExpanded
    }
  })

  function change(next: boolean) {
    setExpanded(next)
    try {
      localStorage.setItem(storageKey, String(next))
    } catch {
      // Storage may be unavailable in private browsing.
    }
  }

  return [expanded, change] as const
}

export function MobileBotSlots({ pid, title, spaces, bots }: Omit<BotSlotsProps, 'updatedAt'>) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const [open, setOpen] = useExpansion(`cadora:bot-slots:sheet:${pid}`)
  const limited = rows?.some(row => row.limited)
  const count = `运行中 ${running ?? '未知'} · 排队 ${queued ?? '未知'}`

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={`${title} Bot 槽位，${count}${limited ? '，额度受限' : ''}`}
        className="flex min-h-11 shrink-0 items-center rounded-lg active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="rail-count inline-flex items-center gap-1.5 tabular-nums">
          Bot 槽位 · {count}
          {limited && <span aria-hidden className="size-1.5 rounded-full bg-warning" />}
        </span>
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl pb-safe">
        <SheetHeader className="pr-14">
          <SheetTitle className="truncate">{title} · Bot 槽位</SheetTitle>
          <p className="text-xs text-muted-foreground tabular-nums">{count}</p>
        </SheetHeader>
        <div className="overflow-y-auto overscroll-contain pb-2 text-[13px] tabular-nums">
          {rows?.length ? <SlotRows rows={rows} mobile /> :
            <p className="px-4 pb-4 text-muted-foreground">{bots ? '暂无可用的 Bot' : '正在加载 Bot…'}</p>}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function SlotRows({ rows, updatedAt = 0, mobile }: {
  rows: ReturnType<typeof projectSlots>['rows']
  updatedAt?: number
  mobile?: boolean
}) {
  const { t } = useTranslation()
  if (!rows?.length) {
    return <p className="px-4 pb-4 text-muted-foreground">{rows ? '暂无可用的 Bot' : 'Bot 数据未知'}</p>
  }
  return (
    <ul className={mobile ? "grid gap-4 px-4 pb-3" : "px-4 pb-3 grid grid-cols-2 gap-x-3 gap-y-3 @2xl:grid-cols-4"}>
      {rows.map(({ bot, space, used, slotLimit, queued, engine, limited, until }) => (
        <li key={bot.id} className={mobile ? "flex min-w-0 flex-wrap items-center justify-between gap-2" : "min-w-0"}>
          <div className="flex min-h-7 flex-wrap items-center gap-x-1.5">
            <MemberAvatar bot={bot} size={24} />
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{bot.name}</span>
            <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs leading-5 text-muted-foreground">
            <span>槽位 <strong className="font-medium text-foreground">{used ?? '未知'}/{slotLimit ?? '未知'}</strong></span>
            <span>排队 {queued ?? '未知'}</span>
          </div>
          {limited && (!space || !engine ? (
            <div className="mt-1 text-xs text-warning">额度受限</div>
          ) : mobile ? (
            <details className="w-full text-xs leading-5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg focus-visible:ring-2 focus-visible:ring-ring">
                <span className="text-warning">额度受限 · {engine.name}</span>
                <span className="shrink-0 font-medium text-primary">解除限制</span>
              </summary>
              <dl><EngineLimit engine={engine} spaceId={space.id} /></dl>
            </details>
          ) : (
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
              <p className="text-muted-foreground">{until && until > updatedAt ? formatBeijingTime(until) + ' 预计恢复' : '恢复时间未知'}</p>
            </div>
          ))}
        </li>
      ))}
    </ul>
  )
}

type BotSlotsProps = {
  spaces?: Space[]
  bots?: Bot[]
  pid: string
  title?: string
  boardLayout?: 'desktop' | 'mobile'
  updatedAt: number
}
