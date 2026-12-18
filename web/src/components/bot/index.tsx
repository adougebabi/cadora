import { AvatarDialog } from './avatar-builder'
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMatch, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight, Palette, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Chip, Control, Field, SwitchField } from '@/components/patterns'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Pill, StatusDot } from '@/components/common'
import { MemberAvatar } from './avatar'
import { isRunningTask } from '@/lib/queue'
import { botStatusTone } from '@/lib/status'
import { useAllBots, useBotDetail, useEngines, useTask, useTasks, useUpdateBot } from '@/lib/queries'
import { useIsDesktop } from '@/lib/use-desktop'
import { unavailable } from '@/lib/types'
import { instanceStatus } from '@/lib/types'
import { EngineBinding } from './engine-binding'
import { useUi } from '@/store/ui'
import type { Bot, TaskSize } from '@/lib/types'
import { BotQuotaCard } from './quota'
import { TierTable } from './tier-table'
import { ReviewHours } from './review-hours'
import { DeleteBotContent, useBotWork, useDeleteFlow } from './delete-bot'

const sheetClass =
  'mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))] md:w-[calc(100%-2rem)] md:max-h-[min(88dvh,calc(100dvh-4rem))] md:rounded-2xl md:data-[side=bottom]:inset-0 md:data-[side=bottom]:m-auto md:data-[side=bottom]:h-fit md:data-[side=bottom]:border md:data-[side=bottom]:data-starting-style:translate-y-2 md:data-[side=bottom]:data-ending-style:translate-y-2'

/** Bot detail: big live avatar, rename, new avatar, status, current work. Opened from any avatar. */
export function BotSheet() {
  const { t } = useTranslation()
  const settings = useMatch({ from: '/p/$pid/settings', shouldThrow: false })
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const settingsBot = settings?.search.bot
  const settingsTab = settings?.search.botTab
  const [avatarBot, setAvatarBot] = useState<string>()
  const openId = useUi((s) => s.botSheet)
  const openBot = useUi((s) => s.openBot)
  const openMembers = useUi((s) => s.openMembers)
  const id = settingsBot || openId
  const bots = useAllBots(!!id)
  const bot = bots.data?.find(b => b.id === id && (!settingsBot || b.projectId === settings?.params.pid))
  const close = () => {
    if (settingsBot) void navigate({ search: ({ tab, avatar }) => ({ tab, avatar }), replace: true })
    openBot(null)
  }
  const editingAvatar = !!bot && avatarBot === bot.id
  return (
    <>
      <Sheet open={!editingAvatar && !!id} onOpenChange={(open) => !open && close()}>
        <SheetContent
          side="bottom"
          overlayClassName="supports-backdrop-filter:backdrop-blur-none"
          className="inset-0 m-auto gap-0 h-fit max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-[40rem] overflow-hidden rounded-(--ui-radius-card) border data-[side=bottom]:h-fit sm:max-h-[calc(100dvh-2rem)]"
        >
          {bot ? <BotDetail key={bot.id} bot={bot} onClose={close}
            settingsTab={settingsBot ? settingsTab ?? 'basic' : undefined}
            onSettingsTab={settingsBot ? next => void navigate({ search: search => ({
              ...search, botTab: next === 'quota' ? 'quota' : undefined,
            }), replace: true }) : undefined}
            onEditAvatar={() => setAvatarBot(bot.id)}
            onNavigate={() => { openBot(null); openMembers(null) }} /> : id ? (
            <div className="space-y-3 p-4 pr-14" aria-busy={bots.isFetching || undefined}>
              <SheetTitle>{t('bot.title')}</SheetTitle>
              <SheetDescription>
                {bots.isFetching ? '正在读取 Bot…' : bots.isError ? '无法读取 Bot 信息' : '找不到这个 Bot'}
              </SheetDescription>
              {bots.isError && <Button size="touch" variant="outline" onClick={() => void bots.refetch()}>重试</Button>}
            </div>
          ) : <SheetTitle className="sr-only">{t('bot.title')}</SheetTitle>}
        </SheetContent>
      </Sheet>
      {editingAvatar && <AvatarDialog key={bot.id} bot={bot} close={() => setAvatarBot(undefined)} />}
    </>
  )
}

function EnginePreferences({ bot, update }: { bot: Bot; update: ReturnType<typeof useUpdateBot> }) {
  const { t } = useTranslation()
  const engines = useEngines()
  const pm = bot.role === 'pm'
  // PM talks through an API engine instance only; it cannot run a coding CLI.
  const list = (engines.data ?? []).filter(e => !pm || e.instance)
  const levels = bot.levels ?? []
  const toggleLevel = (l: TaskSize) => {
    const next = levels.includes(l) ? levels.filter((x) => x !== l) : [...levels, l]
    update.mutate({ id: bot.id, patch: { levels: next } }, { onSuccess: () => toast.success(t('settings.saved')), onError: (e) => toast.error(e.message) })
  }
  return (
    <div className="space-y-3 pb-1">
      {(bot.role === 'dev' || bot.role === 'design' || pm) && (
        <Field id={`fallback-${bot.id}`} label={t('bot.fallback')} hint={t('bot.fallbackHint')}>
          <Control kind="select" native
            value={bot.fallbackEngine ?? ''}
            disabled={update.isPending}
            className="[--field-control-height:var(--ui-control-h-touch)]"
            onChange={(ev) => update.mutate({ id: bot.id, patch: { fallbackEngine: ev.target.value } }, {
              onSuccess: () => toast.success(t('settings.saved')),
              onError: (error) => toast.error(error.message),
            })}
          >
            <option value="">{t('bot.none')}</option>
            {list.filter((e) => e.key !== bot.engineKey).map((e) => (
              <option key={e.key} value={e.key} disabled={unavailable(e)}>{e.label}{unavailable(e) && '（' + (e.instance ? instanceStatus(e) : '未配置') + '）'}</option>
            ))}
          </Control>
        </Field>
      )}
      {(bot.role === 'dev' || bot.role === 'design') && (
        <div role="group" aria-labelledby={`levels-${bot.id}`} className="space-y-2 pt-3">
          <p id={`levels-${bot.id}`} className="text-[15px]">{t('bot.levels')}</p>
          <p className="text-xs text-muted-foreground">{t('bot.levelsHint')}</p>
          <div className="flex flex-wrap gap-2">
            {(['small', 'medium', 'large'] as const).map((l) => (
              <Chip key={l} pressed={levels.includes(l)} disabled={update.isPending} onPressedChange={() => toggleLevel(l)}>
                {t(`board.difficulty.${l}`)}
              </Chip>
            ))}
            {levels.length === 0 && <span className="self-center text-xs text-muted-foreground">{t('bot.levelsAny')}</span>}
          </div>
        </div>
      )}

    </div>
  )
}

/** What a bot's engine is called: an API engine instance by its name, not its engine account ("API 引擎#3"). */
function useEngineName() {
  const engines = useEngines()
  return (b: Bot) => (b.engineKey?.startsWith('api:') && engines.data?.find(e => e.key === b.engineKey)?.instance?.name) || b.engine
}

const detailTabs = [
  { value: 'basic', label: '基础配置' },
  { value: 'quota', label: '额度与用量' },
]

function BotDetail({ bot, onClose, onNavigate, onEditAvatar, settingsTab, onSettingsTab }: {
  bot: Bot
  onClose: () => void
  onNavigate: () => void
  onEditAvatar: () => void
  settingsTab?: string
  onSettingsTab?: (tab: string) => void
}) {
  const { t } = useTranslation()
  const update = useUpdateBot()
  const engines = useEngines()
  const { active, loading } = useBotWork(bot)
  const work = useBotDetail(bot.id, !bot.deleted && bot.role !== 'pm')
  const navigate = useNavigate()
  const [localTab, setLocalTab] = useState('basic')
  const tab = settingsTab ?? localTab
  const scroll = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(bot.name)
  const running = active.find(isRunningTask)
  const taskId = bot.currentTaskId || running?.id
  const tasks = useTasks(bot.projectId)
  const listedTask = tasks.data?.find(task => task.id === taskId)
  const taskQuery = useTask(taskId ?? '', !!taskId && !listedTask && !loading)
  const task = listedTask ?? taskQuery.data
  const save = () => {
    const v = name.trim()
    if (!v || v === bot.name) {
      setName(bot.name)
      setEditing(false)
      return
    }
    update.mutate({ id: bot.id, patch: { name: v } }, {
      onSuccess: () => { setEditing(false); toast(t('bot.renamed', { name: v })) },
      onError: error => toast.error(error.message),
    })
  }
  return (
    <Tabs value={tab} onValueChange={next => {
      if (onSettingsTab) onSettingsTab(next)
      else setLocalTab(next)
      if (scroll.current) scroll.current.scrollTop = 0
    }} className="min-h-0 gap-0 [&_[data-pattern-action]]:[--action-height:var(--ui-control-h-touch)]! [&_:is([data-pattern-control],[data-pattern-switch-field],[data-pattern-segmented])]:[--field-control-height:var(--ui-control-h-touch)]!">
      <header className="shrink-0 px-3 pt-3 sm:px-6 sm:pt-4">
        <div className="flex flex-col items-center text-center">
          <div className={bot.deleted ? undefined : 'hidden sm:block'}><MemberAvatar bot={bot} size={56} label={bot.name} /></div>
          {!bot.deleted && (
            <button type="button" aria-label="搭配头像" onClick={onEditAvatar}
              className="rounded-full focus-visible:ring-3 focus-visible:ring-ring/50 sm:hidden">
              <MemberAvatar bot={bot} size={56} />
            </button>
          )}
          <div className={editing ? 'sr-only' : 'flex min-h-11 max-w-full items-center justify-center'}>
            <SheetTitle className="min-w-0 wrap-anywhere text-(length:--ui-text-1) font-semibold">{bot.name}</SheetTitle>
            {!editing && !bot.deleted && <Button variant="ghost" size="icon-touch" aria-label={t('bot.rename')} onClick={() => { setName(bot.name); setEditing(true) }}>
              <Pencil className="size-4" />
            </Button>}
          </div>
          {editing && (
            <form className="mt-1 flex w-full max-w-xs items-center gap-1" onSubmit={event => { event.preventDefault(); save() }}>
              <Control kind="input" aria-label={t('bot.name')} autoFocus maxLength={16} value={name}
                className="min-w-0 [--field-control-height:var(--ui-control-h-touch)]"
                onChange={event => setName(event.target.value)} />
              <Button type="submit" size="touch" aria-busy={update.isPending || undefined} disabled={update.isPending}>{t('bot.save')}</Button>
              <Button type="button" variant="ghost" size="touch" onClick={() => { setName(bot.name); setEditing(false) }}>取消</Button>
            </form>
          )}
          <SheetDescription className="text-sm">{t(`role.${bot.role}`)}</SheetDescription>
        </div>

        <div className="mt-3 flex min-w-0 items-center gap-2 rounded-(--ui-radius-control) bg-muted/60 px-3">
          <div className="min-w-0 flex-1 py-1 text-xs">
            <div className="flex min-w-0 items-center gap-1">
              <span className="shrink-0 text-muted-foreground">在做什么</span>
              <StatusDot tone={botStatusTone[bot.status]} pulse={bot.status === 'working'} />
              {taskId ? (
                <button type="button" title={task ? task.id + ' ' + task.title : taskId}
                  className="inline-flex min-h-11 min-w-11 max-w-full items-center gap-1 rounded-md text-left font-medium text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => {
                    onNavigate()
                    void navigate({ to: '/p/$pid/task/$tid', params: { pid: bot.projectId, tid: taskId } })
                  }}>
                  <span className="min-w-0 wrap-anywhere line-clamp-2">{taskId}{task && ` ${task.title}`}</span>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden />
                </button>
              ) : <span className="flex min-h-11 min-w-0 items-center wrap-anywhere">
                {loading ? '正在读取任务…' : bot.activity || t(`botStatus.${bot.status}`)}
              </span>}
            </div>
            <div className="pb-1 text-muted-foreground">{t('bot.cost')} <span className="ml-1 tabular-nums text-foreground">${bot.costToday.toFixed(2)}</span></div>
          </div>
          <SwitchField id={`detail-bot-enabled-${bot.id}`} label={t('bot.enabled')}
            className="shrink-0 [--field-control-height:var(--ui-control-h-touch)]"
            checked={bot.enabled} disabled={bot.deleted || update.isPending}
            onCheckedChange={(enabled) => update.mutate({ id: bot.id, patch: { enabled } }, { onError: error => toast.error(error.message) })} />
        </div>
        <TabsList aria-label={t('bot.title')} variant="line"
          className="relative mt-2 grid w-full grid-cols-2 gap-0 p-0 group-data-horizontal/tabs:h-auto min-[769px]:border-b">
          {detailTabs.map(({ value, label }) => (
            <TabsTrigger key={value} value={value}
              className="group/bot-tab h-(--ui-control-h-touch) min-w-11 rounded-none px-0 after:hidden data-active:text-primary-ink dark:data-active:text-primary-ink focus-visible:outline-offset-[-3px]">
              <span className="inline-flex items-center max-[769px]:h-(--ui-control-h-compact) max-[769px]:rounded-full max-[769px]:px-(--ui-space-12) max-[769px]:group-data-active/bot-tab:bg-primary max-[769px]:group-data-active/bot-tab:text-primary-foreground">
                {label}
              </span>
            </TabsTrigger>
          ))}
          <TabsPrimitive.Indicator className="pointer-events-none absolute bottom-0 left-0 hidden h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) bg-primary motion-safe:transition-[translate,width] motion-safe:duration-[360ms] min-[769px]:block" />
        </TabsList>
      </header>

      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-[max(var(--ui-space-12),env(safe-area-inset-bottom))] [scrollbar-gutter:stable] sm:px-6">
        <TabsContent value="basic" keepMounted className="space-y-3 inert:hidden">
          <EngineBinding bot={bot} update={update} onClose={onNavigate} />
          {!bot.deleted && <Button className="hidden w-full sm:inline-flex" variant="outline" size="touch" onClick={onEditAvatar}><Palette />搭配头像</Button>}
          {bot.role !== 'pm' && (
            <TierTable key={bot.engineKey} bot={bot} update={update} engine={engines.data?.find(e => e.key === bot.engineKey)} />
          )}
          {!bot.deleted && bot.role !== 'pm' && (
            <div className="border-t pt-2">
              <DeleteBotBlock bot={bot} work={work} onClose={onClose} />
            </div>
          )}
          {!bot.deleted && (bot.role === 'dev' || bot.role === 'design' || bot.role === 'pm') && (
            <details className="group border-t">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50">
                更多配置 <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden />
              </summary>
              <EnginePreferences bot={bot} update={update} />
              {bot.role === 'pm' && <ReviewHours projectId={bot.projectId} />}
            </details>
          )}
        </TabsContent>
        <TabsContent value="quota" className="inert:hidden">
          <BotQuotaCard bot={bot} />
        </TabsContent>
      </div>
    </Tabs>
  )
}

/** Delete at the bottom of the sheet: the confirm / blocked step opens in place. */
function DeleteBotBlock({ bot, work, onClose }: {
  bot: Bot
  work: ReturnType<typeof useBotDetail>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { activeTaskIds } = work.data ?? {}
  const busy = activeTaskIds ?? (bot.currentTaskId ? [bot.currentTaskId] : [])
  const canDelete = !!activeTaskIds && !busy.length && !work.isError
  const flow = useDeleteFlow(bot, onClose, busy.length > 0)
  const trigger = useRef<HTMLButtonElement>(null)
  const dismiss = () => {
    flow.close()
    requestAnimationFrame(() => trigger.current?.focus())
  }
  if (flow.phase) {
    return (
      <div role="group" aria-label={t('botDelete.delete')} className="space-y-2">
        <DeleteBotContent inSheet bot={bot} phase={busy.length ? 'blocked' : flow.phase} error={flow.error}
          confirmDisabled={!canDelete} pending={flow.pending} onConfirm={flow.confirm} onClose={dismiss} />
        {work.isError && !busy.length && flow.phase === 'confirm' && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            <span>无法读取任务状态</span>
            <Button variant="outline" size="touch" disabled={work.isFetching} onClick={() => void work.refetch()}>重试</Button>
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Button
        ref={trigger}
        variant="outline"
        size="touch"
        className="shrink-0 text-destructive hover:bg-destructive/8 hover:text-destructive aria-disabled:text-muted-foreground"
        aria-disabled={!canDelete || undefined}
        aria-describedby={!canDelete ? 'bot-delete-reason' : undefined}
        onClick={() => { if (canDelete) flow.open() }}
      >
        <Trash2 />
        {t('botDelete.delete')}
      </Button>
      {!canDelete && (
        <p id="bot-delete-reason" className="flex min-w-0 flex-1 basis-36 items-start gap-1.5 text-xs text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-ink" aria-hidden />
          <span className="min-w-0 wrap-anywhere">{busy.length
            ? t('botDelete.busyReason', { name: bot.name, count: busy.length, tasks: busy.slice(0, 2).join('、') + (busy.length > 2 ? ' 等' : '') })
            : work.isError ? '无法读取任务状态' : '正在读取任务状态…'}</span>
        </p>
      )}
      {work.isError && <Button variant="outline" size="touch" disabled={work.isFetching} onClick={() => void work.refetch()}>重试</Button>}
    </div>
  )
}

/** Group members: everyone in the project team, their state, tap for details. */
export function MemberSheet() {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
  const engineName = useEngineName()
  const pid = useUi((s) => s.memberSheet)
  const openMembers = useUi((s) => s.openMembers)
  const openBot = useUi((s) => s.openBot)
  const bots = useAllBots()
  const list = (bots.data ?? []).filter((b) => b.projectId === pid && !b.deleted)
  return (
    <Sheet open={!!pid} onOpenChange={(o) => !o && openMembers(null)}>
      <SheetContent side="bottom" className={sheetClass}>
        <div className="px-4 pt-5">
          <SheetTitle className="text-[17px] font-semibold">{t('group.members')} · {list.length}</SheetTitle>
          <SheetDescription className="text-[13px]">{t('group.membersHint')}</SheetDescription>
        </div>
        <ul className="px-2">
          {list.map((b) => {
            const engine = engineName(b) || t('bot.noModel')
            const binding = [b.engineBinding?.spaceName, engine].filter(Boolean).join(' · ')
            const working = b.status === 'working'
            const disabled = !b.enabled && !working
            const status = t(`botStatus.${b.status}`)
            const mobileStatus = working && b.currentTaskId ? t('botList.running', { task: b.currentTaskId })
              : disabled ? t('botList.disabled') : status
            return (
              <li key={b.id}>
                <button type="button" onClick={() => openBot(b.id)} className="flex min-h-16 w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-accent">
                  <MemberAvatar bot={b} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-medium max-[769px]:truncate">{b.name}</span>
                      <Pill tone="neutral" className="max-[769px]:shrink-0">{t(`role.${b.role}`)}</Pill>
                    </div>
                    {desktop ? (
                      <p className="truncate text-[13px] text-muted-foreground">{b.activity ?? status} · {engine}</p>
                    ) : (
                      <>
                        <p className="truncate text-(length:--ui-text-compact-meta) text-muted-foreground" title={binding}>{binding}</p>
                        <p className="mt-(--ui-space-4) flex min-w-0 items-center gap-(--ui-space-4) text-(length:--ui-text-compact-meta) text-muted-foreground">
                          <span className="flex shrink-0" aria-hidden="true">
                            <StatusDot tone={disabled ? 'neutral' : botStatusTone[b.status]} pulse={working} />
                          </span>
                          <span className="truncate" title={mobileStatus}>{mobileStatus}</span>
                        </p>
                      </>
                    )}
                  </div>
                  {desktop && <StatusDot tone={botStatusTone[b.status]} pulse={working} />}
                </button>
              </li>
            )
          })}
        </ul>
      </SheetContent>
    </Sheet>
  )
}

/** Overlapping avatars for headers and list rows. */
export function AvatarStack({ bots, size = 28, max = 4 }: { bots: Bot[]; size?: number; max?: number }) {
  const shown = bots.slice(0, max)
  return (
    <span className="flex items-center">
      {shown.map((b, i) => (
        <span key={b.id} className="rounded-full ring-2 ring-background" style={{ marginLeft: i ? -size * 0.3 : 0 }}>
          <MemberAvatar bot={b} size={size} />
        </span>
      ))}
      {bots.length > max && <span className="ml-1 text-xs text-muted-foreground tabular-nums">+{bots.length - max}</span>}
    </span>
  )
}
