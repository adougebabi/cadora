import { useRef, useState } from 'react'
import { ChevronDown, Hourglass } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { availableNote, projectOccupancy, projectSlots, projectSpaceShares } from '@/lib/slots'
import { formatBeijingTime } from '@/lib/wait-reason'
import type { Bot, Space } from '@/lib/types'
import { MemberAvatar } from '@/components/bot/avatar'
import { EngineLimit } from '@/components/engine-limit'
import { Action, ModalDialog } from '@/components/patterns'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

function slotSummary(running: number | null | undefined, queued: number | undefined) {
  return running == null || queued == null ? '未知' : `运行中 ${running} · 排队 ${queued}`
}

const count = (value: number | undefined) => value ?? '未知'

/** This project's slots on each of its spaces. */
function SpaceShares({ spaces, pid }: { spaces?: Space[]; pid: string }) {
  const shares = projectSpaceShares(spaces, pid)
  if (!shares?.length) {
    return <p className="text-muted-foreground">{shares ? '还没有分配空间' : '槽位份额未知（尚未收到空间数据）'}</p>
  }
  return (
    <dl aria-label="按空间的槽位" className="grid gap-(--ui-space-12)">
      {shares.map(({ space, running, available, slots, others, unattributed }) => (
        <div key={space.id} data-space-share={space.id} className="min-w-0">
          <dt className="font-medium text-foreground [overflow-wrap:anywhere]">{space.name}</dt>
          <dd className="text-foreground">在用 {count(running)} · 当前可用 {count(available)} · 空间槽位 {count(slots)}</dd>
          <dd className="text-muted-foreground">
            其他项目占用 {count(others)}{!!unattributed && ` · 归属未知 ${unattributed}`}
            {(running == null || available == null) && ` · ${space.state === 'online' ? '空间还没有上报项目份额' : '空间不在线，暂无份额'}`}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Worker slots held by other projects, reported separately from this project's runs. */
function sharedSlotsText(spaces: Space[] | undefined, pid: string) {
  if (!spaces) return ''
  const occupancy = projectOccupancy(spaces, pid)
  if (!occupancy) return '其他项目占用 未知'
  return [
    occupancy.others > 0 && `其他项目占用 ${occupancy.others}`,
    occupancy.unknown > 0 && `归属未知 ${occupancy.unknown}`,
  ].filter(Boolean).join(' · ')
}

export function BotSlots(props: BotSlotsProps) {
  return <SlotPanel key={props.pid} {...props} />
}

function SlotPanel({ spaces, bots, pid, title, updatedAt, runningCount, board }: BotSlotsProps) {
  const { rows, queued } = projectSlots(spaces, bots, pid)
  const shared = sharedSlotsText(spaces, pid)
  const unknownReason = runningCount == null && queued == null ? '尚未收到项目运行数和排队数'
    : queued == null ? '尚未收到排队数' : runningCount == null ? '尚未收到项目运行数' : undefined
  const [expanded, setExpanded] = useState(false)
  const details = useRef<HTMLDivElement>(null)
  const limited = rows?.some(row => row.limited)

  return (
    <section aria-label="Bot 槽位" className={cn(
      '@container shrink-0 rounded-(--ui-radius-card) bg-card text-(length:--ui-text-tab) tabular-nums',
      board && 'h-(--ui-control-h-touch)',
      board && expanded && 'rounded-b-none',
    )}>
      <Popover open={expanded} onOpenChange={setExpanded}>
        <h3>
          <PopoverTrigger
            onMouseDown={event => {
              if (event.button !== 0) return
              event.preventDefault()
              event.currentTarget.focus({ preventScroll: true })
            }}
            render={<Action variant="ghost" className={cn(
              'flex h-(--ui-control-h-touch) w-full gap-(--ui-space-8) rounded-(--ui-radius-card) px-(--ui-space-12) text-start text-(length:--ui-text-tab)',
              board && expanded && 'rounded-b-none',
            )} />}>
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">{title ?? 'Bot 槽位'}</span>
            {limited && <span className={cn('shrink-0 text-warning-ink', board && 'hidden @sm:inline')}>额度受限</span>}
            <span className="flex min-w-0 items-center gap-(--ui-space-8) text-muted-foreground">
              <span className={cn('shrink-0', !board && 'hidden @sm:inline')}>每 3 秒更新</span>
              <span className="shrink-0" title={unknownReason}>{slotSummary(runningCount, queued)}</span>
              {shared && <span className={cn('min-w-0 truncate', board && 'hidden @md:inline')} title={shared}>{shared}</span>}
            </span>
            <ChevronDown aria-hidden className={cn('size-(--ui-space-16) shrink-0 text-muted-foreground', expanded && 'rotate-180')} />
          </PopoverTrigger>
        </h3>
        <PopoverContent ref={details} initialFocus={details} positionMethod="fixed" sideOffset={board ? 0 : undefined}
          aria-label={title ? `${title} · Bot 槽位` : 'Bot 槽位详情'}
          className={cn('@container w-(--anchor-width) max-w-(--available-width) px-0', board && 'data-[side=bottom]:rounded-t-none')}>
          {board && (
            <section aria-label="空间份额" className="space-y-(--ui-space-8) px-(--ui-space-16) pb-(--ui-space-16) text-(length:--ui-text-tab)">
              <h4 className="font-medium">本项目在各空间的槽位</h4>
              <SpaceShares spaces={spaces} pid={pid} />
              <p className="text-muted-foreground">{availableNote}</p>
            </section>
          )}
          <SlotRows rows={rows} updatedAt={updatedAt} standardAction />
          {board && <BoardMergeSlots pid={pid} spaces={spaces} {...board} />}
        </PopoverContent>
      </Popover>
      {!board && <div className="px-(--ui-space-12) pb-(--ui-space-12)"><SpaceShares spaces={spaces} pid={pid} /></div>}
    </section>
  )
}

type BoardSlotProps = { cachedSpaces?: Space[]; mergeSpaceIds?: string[] }

function BoardMergeSlots({ pid, spaces, cachedSpaces, mergeSpaceIds }: BoardSlotProps & {
  pid: string
  spaces?: Space[]
}) {
  // Keep space names visible during a read error while leaving counts unknown.
  const mergeSpaces = (spaces ?? cachedSpaces)?.filter(space => {
    const assigned = mergeSpaceIds?.length ? mergeSpaceIds.includes(space.id) : space.projects.includes(pid)
    return assigned || space.running?.some(run => run.kind === 'integrate' && run.projectId === pid)
  })
  return (
    <section aria-label="合并槽位" className="space-y-(--ui-space-8) px-(--ui-space-16) pt-(--ui-space-16)">
      <h4 className="font-medium">合并槽位</h4>
      {mergeSpaces?.length ? (
        <table className="w-full text-start">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="text-start font-normal">空间</th>
              <th scope="col" className="whitespace-nowrap pl-(--ui-space-8) text-right font-normal">占用</th>
              <th scope="col" className="whitespace-nowrap pl-(--ui-space-8) text-right font-normal">排队合并</th>
            </tr>
          </thead>
          <tbody>
            {mergeSpaces.map(space => {
              const merge = spaces && space.state === 'online' ? space.mergeSlots : undefined
              const usage = merge?.used == null || merge.limit == null ? undefined : `${merge.used}/${merge.limit}`
              return (
                <tr key={space.id}>
                  <th scope="row" className="pt-(--ui-space-8) text-start font-medium [overflow-wrap:anywhere]">{space.name}</th>
                  <td className="pl-(--ui-space-8) pt-(--ui-space-8) text-right" title={usage == null ? '空间未上报合并槽位占用或上限' : undefined}>{usage ?? '未知'}</td>
                  <td className="pl-(--ui-space-8) pt-(--ui-space-8) text-right" title={merge?.queued == null ? '空间未上报排队合并数' : undefined}>{merge?.queued ?? '未知'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : <p className="text-muted-foreground">未知（尚未收到合并空间数据）</p>}
    </section>
  )
}

function useExpansion(storageKey: string) {
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === 'true'
    } catch {
      return false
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

export function MobileBotSlots({ pid, title, spaces, bots, standardAction }: Omit<BotSlotsProps, 'updatedAt' | 'runningCount' | 'board'> & {
  allowPageScroll?: boolean
  standardAction?: boolean
}) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const [open, setOpen] = useExpansion(`cadora:bot-slots:sheet:${pid}`)
  const limited = rows?.some(row => row.limited)
  const shared = sharedSlotsText(spaces, pid)
  const summary = [slotSummary(running, queued), shared].filter(Boolean).join(' · ')

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title={`${title} · Bot 槽位`}
      description={summary}
      trigger={
        <button
          type="button"
          aria-label={`${title} Bot 槽位，${summary}${limited ? '，额度受限' : ''}`}
          className="flex min-h-11 max-w-full shrink-0 items-center rounded-lg active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="rail-count inline-flex min-w-0 items-center gap-1.5 tabular-nums">
            <span className="truncate">Bot 槽位 · {summary}</span>
            {limited && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />}
          </span>
        </button>
      }
    >
      <div className="text-xs tabular-nums">
        {rows?.length ? <SlotRows rows={rows} mobile standardAction={standardAction} /> :
          <p className="text-muted-foreground">{bots ? '暂无可用的 Bot' : '正在加载 Bot…'}</p>}
      </div>
    </ModalDialog>
  )
}

function SlotRows({ rows, updatedAt = 0, mobile, standardAction }: {
  rows: ReturnType<typeof projectSlots>['rows']
  updatedAt?: number
  mobile?: boolean
  standardAction?: boolean
}) {
  const { t } = useTranslation()
  if (!rows?.length) {
    return <p className="px-4 pb-4 text-muted-foreground">{rows ? '暂无可用的 Bot' : 'Bot 数据未知'}</p>
  }
  return (
    <ul className={mobile ? "grid gap-4 px-4 pb-3" : "grid gap-(--ui-space-12) px-(--ui-space-16) @xs:grid-cols-2 @2xl:grid-cols-4"}>
      {rows.map(({ bot, bound, space, used, share, queued, engine, limited, until }) => (
        <li key={bot.id} className={mobile ? "flex min-w-0 flex-wrap items-center justify-between gap-2" : "min-w-0"}>
          <div className="flex min-h-7 flex-wrap items-center gap-x-1.5">
            <MemberAvatar bot={bot} size={24} />
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{bot.name}</span>
            <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs leading-5 text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full',
                  used && used > 0 ? 'bg-running-ink' : 'bg-muted-foreground/40',
                )}
              />
              <span className={used && used > 0 ? 'font-medium text-foreground' : undefined}>
                运行 {used ?? '未知'}
              </span>
            </span>
            <span aria-hidden className="text-muted-foreground/50">·</span>
            <span title={share == null ? '绑定的空间还没有上报这个 Bot 的份额' : undefined}>份额 {count(share)}</span>
            <span aria-hidden className="text-muted-foreground/50">·</span>
            <span className={cn('inline-flex items-center gap-1', queued && queued > 0 ? 'font-medium text-warning-ink' : 'text-muted-foreground')}>
              {queued != null && queued > 0 && <Hourglass aria-hidden className="size-(--ui-space-12) shrink-0" />}
              <span>排队 {queued ?? '未知'}</span>
            </span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {bot.spaceId ? `绑定空间 ${bound?.name ?? '未知'}` : '未绑定空间'}
          </p>
          {limited && (!space || !engine ? (
            <div className="mt-1 text-xs text-warning-ink">额度受限</div>
          ) : mobile ? (
            <details className="w-full text-xs leading-5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg focus-visible:ring-2 focus-visible:ring-ring">
                <span className="text-warning-ink">额度受限 · {engine.name}</span>
                <span className="shrink-0 font-medium text-primary-ink">解除限制</span>
              </summary>
              <dl><EngineLimit engine={engine} spaceId={space.id} standardAction={standardAction} /></dl>
            </details>
          ) : (
            <div className="mt-1 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 text-warning-ink">
                <span>额度受限</span>
                <ModalDialog
                  trigger={<Action variant="ghost" size="responsive" aria-label={bot.name + ' 解除额度限制'}>解除限制</Action>}
                  title={`${bot.name} · 额度受限`}
                >
                  <dl className="text-sm"><EngineLimit engine={engine} spaceId={space.id} spaceName={space.name} standardAction={standardAction} /></dl>
                </ModalDialog>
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
  runningCount: number | null
  board?: BoardSlotProps
  spaces?: Space[]
  bots?: Bot[]
  pid: string
  title?: string
  updatedAt: number
}
