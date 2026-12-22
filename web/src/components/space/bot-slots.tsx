import { useState } from 'react'
import { ChevronDown, GitMerge, Hourglass } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { projectSlots } from '@/lib/slots'
import { formatBeijingTime } from '@/lib/wait-reason'
import type { Bot, Space } from '@/lib/types'
import { MemberAvatar } from '@/components/bot/avatar'
import { EngineLimit } from '@/components/engine-limit'
import { Action, ModalDialog } from '@/components/patterns'
import { cn } from '@/lib/utils'

export function BotSlots(props: BotSlotsProps) {
  return <SlotPanel key={props.pid} {...props} />
}

function SlotPanel({ spaces, bots, pid, title, updatedAt, boardLayout, mergeSpaceIds }: BotSlotsProps) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const storageKey = `cadora:bot-slots:${pid}`
  const [expanded, setExpanded] = useExpansion(storageKey, boardLayout === 'desktop')
  const limited = rows?.some(row => row.limited)
  const toggle = () => setExpanded(!expanded)

  return (
    <section aria-label={boardLayout ? '看板槽位' : 'Bot 槽位'} className="@container rounded-2xl bg-card text-(length:--ui-text-tab) tabular-nums">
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
            {expanded && <span className={running ? 'size-2 rounded-full bg-running-ink' : 'size-2 rounded-full bg-muted-foreground/40'} />}
            运行中 {running ?? '未知'}
          </span>
          {!expanded && <span className="text-muted-foreground">·</span>}
          <span className="shrink-0 text-muted-foreground">排队 {queued ?? '未知'}</span>
          {!expanded && limited && <span className="shrink-0 text-xs text-warning-ink">额度受限</span>}
          <ChevronDown aria-hidden className={expanded ? 'ml-auto size-4 shrink-0 rotate-180 text-muted-foreground @sm:ml-0' : 'ml-auto size-4 shrink-0 text-muted-foreground'} />
        </button>
      </h3>
      {expanded && <SlotRows rows={rows} updatedAt={updatedAt} standardAction />}
      {boardLayout && <BoardMergeSlots pid={pid} spaces={spaces} mergeSpaceIds={mergeSpaceIds} />}
    </section>
  )
}

function BoardMergeSlots({ pid, spaces, mergeSpaceIds }: Pick<BotSlotsProps, 'pid' | 'spaces' | 'mergeSpaceIds'>) {
  const sources = spaces?.filter(space => {
    const assigned = mergeSpaceIds?.length ? mergeSpaceIds.includes(space.id) : space.projects.includes(pid)
    return assigned || space.running?.some(run => run.kind === 'integrate' && run.projectId === pid)
  })
  return (
    <div role="group" aria-label="合并槽位" className="mx-(--ui-space-12) border-t @sm:mx-(--ui-space-16)">
      {sources?.length ? sources.map((space, index) => (
        <MergeSlotRow
          key={space.id}
          merge={space.mergeSlots}
          showLabel={index === 0}
          spaceName={sources.length > 1 ? space.name : undefined}
        />
      )) : <MergeSlotRow />}
    </div>
  )
}

export function MergeSlotRow({ merge, showLabel = true, spaceName, alignQueue }: {
  merge?: Space['mergeSlots']
  showLabel?: boolean
  spaceName?: string
  alignQueue?: boolean
}) {
  const usage = merge?.used == null || merge.limit == null ? undefined : `${merge.used}/${merge.limit}`
  return (
    <div className="flex flex-wrap items-center gap-x-(--ui-space-12) gap-y-(--ui-space-4) py-(--ui-space-8) text-(length:--ui-text-tab) tabular-nums @sm:gap-x-(--ui-space-20)">
      {showLabel && <span className="inline-flex items-center gap-(--ui-space-4) font-medium">
        <GitMerge aria-hidden className="size-(--ui-space-16) text-muted-foreground" />合并槽位
      </span>}
      {spaceName && <span className="min-w-0 break-words text-muted-foreground">{spaceName}</span>}
      <span className="text-muted-foreground">
        占用 <strong className="font-medium text-foreground" title={usage == null ? '空间数据未返回合并槽位占用或上限' : undefined}>{usage ?? '未知'}</strong>
      </span>
      <span className={cn('text-muted-foreground', alignQueue && 'ml-auto')} title={merge?.queued == null ? '空间数据未返回排队合并数' : undefined}>
        排队合并 {merge?.queued ?? '未知'}
      </span>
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

export function MobileBotSlots({ pid, title, spaces, bots, standardAction }: Omit<BotSlotsProps, 'updatedAt'> & {
  allowPageScroll?: boolean
  standardAction?: boolean
}) {
  const { rows, running, queued } = projectSlots(spaces, bots, pid)
  const [open, setOpen] = useExpansion(`cadora:bot-slots:sheet:${pid}`)
  const limited = rows?.some(row => row.limited)
  const count = `运行中 ${running ?? '未知'} · 排队 ${queued ?? '未知'}`

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title={`${title} · Bot 槽位`}
      description={count}
      trigger={
        <button
          type="button"
          aria-label={`${title} Bot 槽位，${count}${limited ? '，额度受限' : ''}`}
          className="flex min-h-11 shrink-0 items-center rounded-lg active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="rail-count inline-flex items-center gap-1.5 tabular-nums">
            Bot 槽位 · {count}
            {limited && <span aria-hidden className="size-1.5 rounded-full bg-warning" />}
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
    <ul className={mobile ? "grid gap-4 px-4 pb-3" : "px-4 pb-3 grid grid-cols-2 gap-x-3 gap-y-3 @2xl:grid-cols-4"}>
      {rows.map(({ bot, space, used, queued, engine, limited, until }) => (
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
            <span className={cn('inline-flex items-center gap-1', queued && queued > 0 ? 'font-medium text-warning-ink' : 'text-muted-foreground')}>
              {queued && queued > 0 && <Hourglass aria-hidden className="size-3 shrink-0" />}
              <span>排队 {queued ?? '未知'}</span>
            </span>
          </div>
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
  spaces?: Space[]
  bots?: Bot[]
  pid: string
  title?: string
  boardLayout?: 'desktop' | 'mobile'
  mergeSpaceIds?: string[]
  updatedAt: number
}
