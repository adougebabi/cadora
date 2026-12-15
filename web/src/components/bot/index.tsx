import { AvatarBuilder } from './avatar-builder'
import { EngineLimit } from '@/components/engine-limit'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronRight, Pencil, Server, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Pill, StatusDot, TimeAgo } from '@/components/common'
import { MemberAvatar } from './avatar'
import { botStatusTone } from '@/lib/status'
import { useAllBots, useEngines, useSpaces, useTasks, useUpdateBot } from '@/lib/queries'
import { unavailable } from '@/lib/types'
import { instanceStatus } from '@/lib/types'
import { EngineSelect } from './add-bot'
import { cn } from '@/lib/utils'
import { useUi } from '@/store/ui'
import type { Bot, EngineChoice as EngineOption, ModelTier, TaskSize } from '@/lib/types'
import { BotQuotaCard } from '@/components/quota'
import { DeleteBotContent, useBotWork, useDeleteFlow } from './delete-bot'

const sheetClass =
  'mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))] md:w-[calc(100%-2rem)] md:max-h-[min(88dvh,calc(100dvh-4rem))] md:rounded-2xl md:data-[side=bottom]:inset-0 md:data-[side=bottom]:m-auto md:data-[side=bottom]:h-fit md:data-[side=bottom]:border md:data-[side=bottom]:data-starting-style:translate-y-2 md:data-[side=bottom]:data-ending-style:translate-y-2'

/** Bot detail: big live avatar, rename, new avatar, status, current work. Opened from any avatar. */
export function BotSheet() {
  const { t } = useTranslation()
  const id = useUi((s) => s.botSheet)
  const openBot = useUi((s) => s.openBot)
  const bots = useAllBots(!!id)
  const bot = bots.data?.find((b) => b.id === id)
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && openBot(null)}>
      <SheetContent
        side="bottom"
        className="inset-0 m-auto h-fit max-h-[min(88dvh,calc(100dvh-2rem))] w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-2xl border"
        render={({ children, ...props }) => (
          <div {...props}>
            <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))]">
              {children}
            </div>
          </div>
        )}
      >
        {bot ? <BotDetail bot={bot} /> : <SheetTitle className="sr-only">{t('bot.title')}</SheetTitle>}
      </SheetContent>
    </Sheet>
  )
}

/** The bot's engine and, for dev and design, the engine to switch to when its quota runs low. */
function EngineChoice({ bot }: { bot: Bot }) {
  const { t } = useTranslation()
  const engines = useEngines()
  const spaces = useSpaces()
  const update = useUpdateBot()
  const projectSpaces = (spaces.data ?? []).filter((s) => s.projects.includes(bot.projectId)).map((s) => s.id)
  const list = engines.data ?? []
  const openBot = useUi(s => s.openBot)
  const openMembers = useUi(s => s.openMembers)
  const levels = bot.levels ?? []
  const toggleLevel = (l: TaskSize) => {
    const next = levels.includes(l) ? levels.filter((x) => x !== l) : [...levels, l]
    update.mutate({ id: bot.id, patch: { levels: next } }, { onSuccess: () => toast.success(t('settings.saved')), onError: (e) => toast.error(e.message) })
  }
  const set = (patch: { engineKey?: string; fallbackEngine?: string }, done: string) =>
    update.mutate({ id: bot.id, patch }, { onSuccess: () => toast.success(done), onError: (e) => toast.error(e.message) })
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <div>
        <p className="text-[15px]">{t('bot.engine')}</p>
        <p className="text-xs text-muted-foreground">{t('bot.engineHint')}</p>
      </div>
      {(spaces.data ?? []).filter(s => projectSpaces.includes(s.id)).map(s =>
        s.engines.filter(e => bot.engineKey !== 'api' && e.name === bot.engine && e.state === 'limited' && list.some(item => item.label === e.name)).map(e => (
          <dl key={s.id + e.name} className="text-[13px]">
            <EngineLimit spaceId={s.id} spaceName={s.name} engine={e} />
          </dl>
        )))}
      <EngineSelect list={list} value={bot.engineKey ?? ''} current={bot.engine} spaces={projectSpaces}
        disabled={update.isPending} close={() => { openBot(null); openMembers(null) }}
        change={key => {
          const e = list.find(item => item.key === key)
          if (e && !unavailable(e)) set({ engineKey: key, ...(key === bot.fallbackEngine ? { fallbackEngine: '' } : {}) }, t('bot.engineSwitched', { engine: e.label }))
        }} />
      {(bot.role === 'dev' || bot.role === 'design') && (
        <div className="space-y-1 pt-3">
          <label htmlFor={`fallback-${bot.id}`} className="text-[15px]">{t('bot.fallback')}</label>
          <p className="text-xs text-muted-foreground">{t('bot.fallbackHint')}</p>
          <select
            id={`fallback-${bot.id}`}
            value={bot.fallbackEngine ?? ''}
            disabled={update.isPending}
            onChange={(ev) => set({ fallbackEngine: ev.target.value }, t('settings.saved'))}
            className="h-11 w-full rounded-lg border bg-card px-3 text-[15px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">{t('bot.none')}</option>
            {list.filter((e) => e.key !== bot.engineKey).map((e) => (
              <option key={e.key} value={e.key} disabled={unavailable(e)}>{e.label}{unavailable(e) && '（' + (e.instance ? instanceStatus(e) : '未配置') + '）'}</option>
            ))}
          </select>
        </div>
      )}
      {(bot.role === 'dev' || bot.role === 'design') && (
        <div role="group" aria-labelledby={`levels-${bot.id}`} className="space-y-2 pt-3">
          <p id={`levels-${bot.id}`} className="text-[15px]">{t('bot.levels')}</p>
          <p className="text-xs text-muted-foreground">{t('bot.levelsHint')}</p>
          <div className="flex flex-wrap gap-2">
            {(['small', 'medium', 'large'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={levels.includes(l)}
                disabled={update.isPending}
                onClick={() => toggleLevel(l)}
                className={cn('h-11 rounded-lg border px-3 text-[13px]', levels.includes(l) ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-accent')}
              >
                {t(`board.difficulty.${l}`)}
              </button>
            ))}
            {levels.length === 0 && <span className="self-center text-xs text-muted-foreground">{t('bot.levelsAny')}</span>}
          </div>
        </div>
      )}
      {bot.role !== 'pm' && <TierTable bot={bot} engine={list.find(e => e.key === bot.engineKey)} />}
    </div>
  )
}

const TIER_SIZES = ['small', 'medium', 'large'] as const

/**
 * The bot's model ladder: a model and thinking effort for small, medium and large work. Checking work (AI
 * verification, conflicts) takes the small rung, a technical plan the large one, building follows the
 * task's size. Placeholder layout until the visual design lands.
 */
function TierTable({ bot, engine }: { bot: Bot; engine?: EngineOption }) {
  const { t } = useTranslation()
  const update = useUpdateBot()
  const [draft, setDraft] = useState<Partial<Record<TaskSize, ModelTier>>>(bot.tiers ?? {})
  useEffect(() => setDraft(bot.tiers ?? {}), [bot.tiers])
  const key = bot.engineKey ?? ''
  if (!key || key === 'script' || key === 'api' || key.startsWith('api:')) return null
  const efforts = engine?.efforts ?? []
  const freeEffort = !engine?.builtin // engines defined in the app take any effort ({effort})
  const listId = `tier-models-${bot.id}`
  const set = (size: TaskSize, field: keyof ModelTier, value: string) => setDraft(d => ({ ...d, [size]: { ...d[size], [field]: value } }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(bot.tiers ?? {})
  const save = () => update.mutate({ id: bot.id, patch: { tiers: draft } }, { onSuccess: () => toast.success(t('settings.saved')), onError: e => toast.error(e.message) })
  const field = 'h-11 min-w-0 rounded-lg border bg-card px-3 text-[15px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50'
  return (
    <div role="group" aria-labelledby={`tiers-${bot.id}`} className="space-y-2 pt-3">
      <p id={`tiers-${bot.id}`} className="text-[15px]">{t('bot.tiers')}</p>
      <p className="text-xs text-muted-foreground">{t('bot.tiersHint')}</p>
      {!!engine?.models?.length && <datalist id={listId}>{engine.models.map(m => <option key={m} value={m} />)}</datalist>}
      {TIER_SIZES.map(size => (
        <div key={size} className="grid grid-cols-[3.5rem_1fr_7rem] items-center gap-2">
          <span className="text-[13px] text-muted-foreground">{t(`board.difficulty.${size}`)}</span>
          <input aria-label={t('bot.tierModel', { size: t(`board.difficulty.${size}`) })} className={field} list={listId}
            placeholder={t('bot.tierDefault')} value={draft[size]?.model ?? ''} onChange={e => set(size, 'model', e.target.value)} />
          {efforts.length > 0 ? (
            <select aria-label={t('bot.tierEffort', { size: t(`board.difficulty.${size}`) })} className={field}
              value={draft[size]?.effort ?? ''} onChange={e => set(size, 'effort', e.target.value)}>
              <option value="">{t('bot.tierDefault')}</option>
              {efforts.map(x => <option key={x} value={x}>{x}</option>)}
            </select>
          ) : freeEffort ? (
            <input aria-label={t('bot.tierEffort', { size: t(`board.difficulty.${size}`) })} className={field}
              placeholder={t('bot.tierDefault')} value={draft[size]?.effort ?? ''} onChange={e => set(size, 'effort', e.target.value)} />
          ) : <span className="text-xs text-muted-foreground">{t('bot.tierNoEffort')}</span>}
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t('bot.tierUse')}</p>
        <Button size="sm" variant="outline" disabled={!dirty || update.isPending} onClick={save}>{t('bot.tierSave')}</Button>
      </div>
    </div>
  )
}

function BotDetail({ bot }: { bot: Bot }) {
  const { t } = useTranslation()
  const update = useUpdateBot()
  const spaces = useSpaces()
  const tasks = useTasks(bot.projectId)
  const navigate = useNavigate()
  const openBot = useUi((s) => s.openBot)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(bot.name)
  useEffect(() => setName(bot.name), [bot.name])
  const space = spaces.data?.find((s) => s.id === bot.spaceId)
  const task = tasks.data?.find((x) => x.id === bot.currentTaskId)
  const save = () => {
    const v = name.trim()
    setEditing(false)
    if (!v || v === bot.name) return
    update.mutate({ id: bot.id, patch: { name: v } }, { onSuccess: () => toast(t('bot.renamed', { name: v })) })
  }
  return (
    <div className="space-y-5 px-4 pt-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <MemberAvatar bot={bot} size={96} label={bot.name} />
        {editing ? (
          <form
            className="flex w-full max-w-xs gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <label htmlFor="bot-name" className="sr-only">{t('bot.name')}</label>
            <input id="bot-name" autoFocus maxLength={16} value={name} onChange={(e) => setName(e.target.value)} className="h-11 min-w-0 flex-1 rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            <Button type="submit" size="touch" disabled={update.isPending}>{t('bot.save')}</Button>
          </form>
        ) : (
          <div>
            <SheetTitle className="flex items-center justify-center gap-1 text-[20px] font-semibold">
              {bot.name}
              <Button variant="ghost" size="icon-touch" aria-label={t('bot.rename')} onClick={() => setEditing(true)}>
                <Pencil className="size-4" />
              </Button>
            </SheetTitle>
            <SheetDescription className="text-[13px]">
              {t(`role.${bot.role}`)} · {bot.engine}{bot.model ? ` · ${bot.model}` : ''}
            </SheetDescription>
          </div>
        )}
      </div>

      <AvatarBuilder bot={bot} />

      <EngineChoice bot={bot} />
      {(bot.role !== 'pm' || bot.engineKey === 'api') && <BotQuotaCard key={bot.engine} bot={bot} />}

      <dl className="rounded-xl border bg-card p-1 text-[15px]">
        <div className="flex min-h-12 items-center gap-3 px-3">
          <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.status')}</dt>
          <dd className="flex min-w-0 flex-1 items-center gap-2">
            <StatusDot tone={botStatusTone[bot.status]} pulse={bot.status === 'working'} />
            {t(`botStatus.${bot.status}`)}
            {bot.activity && <span className="truncate text-[13px] text-muted-foreground">· {bot.activity}</span>}
          </dd>
        </div>
        {task && (
          <button
            className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-accent active:bg-accent"
            onClick={() => {
              openBot(null)
              navigate({ to: '/p/$pid/task/$tid', params: { pid: bot.projectId, tid: task.id } })
            }}
          >
            <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.task')}</dt>
            <dd className="min-w-0 flex-1 truncate">
              <span className="mr-1.5 font-mono text-xs text-muted-foreground">{task.id}</span>
              {task.title}
            </dd>
            <ChevronRight className="size-4 text-muted-foreground" />
          </button>
        )}
        {space && (
          <div className="flex min-h-12 items-center gap-3 px-3">
            <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.space')}</dt>
            <dd className="flex items-center gap-1.5"><Server className="size-4 text-muted-foreground" />{space.name}</dd>
          </div>
        )}
        <div className="flex min-h-12 items-center gap-3 px-3">
          <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.cost')}</dt>
          <dd className="tabular-nums">${bot.costToday.toFixed(2)}</dd>
        </div>
        <div className="flex min-h-12 items-center gap-3 px-3">
          <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.lastSeen')}</dt>
          <dd><TimeAgo at={bot.lastSeen} className="text-[15px] text-foreground" /></dd>
        </div>
        <div className="flex min-h-12 items-center gap-3 px-3">
          <dt className="flex-1 text-[15px]">{t('bot.enabled')}</dt>
          <dd><Switch checked={bot.enabled} aria-label={t('bot.enabled')} disabled={bot.deleted} onCheckedChange={(enabled) => update.mutate({ id: bot.id, patch: { enabled } })} /></dd>
        </div>
      </dl>
      {!bot.deleted && bot.role !== 'pm' && <DeleteBotBlock bot={bot} />}
    </div>
  )
}

/** Delete at the bottom of the sheet: the confirm / blocked step opens in place. */
function DeleteBotBlock({ bot }: { bot: Bot }) {
  const { t } = useTranslation()
  const openBot = useUi((s) => s.openBot)
  const { active } = useBotWork(bot)
  const flow = useDeleteFlow(bot, () => openBot(null))
  if (flow.phase) {
    return (
      <div role="group" aria-label={t('botDelete.delete')} className="rounded-xl border border-destructive/35 bg-card p-4">
        <DeleteBotContent inSheet bot={bot} phase={flow.phase} error={flow.error} pending={flow.pending} onConfirm={flow.confirm} onClose={flow.close} />
      </div>
    )
  }
  return (
    <div className="pt-1">
      <Button
        variant="outline"
        size="touch"
        className="w-full text-destructive hover:bg-destructive/8 hover:text-destructive aria-disabled:text-muted-foreground"
        aria-disabled={active.length > 0 || undefined}
        aria-describedby={active.length ? 'bot-delete-reason' : undefined}
        onClick={flow.open}
      >
        <Trash2 />
        {t('botDelete.delete')}
      </Button>
      {active.length > 0 && (
        <p id="bot-delete-reason" className="mt-1.5 text-center text-xs text-muted-foreground">
          {t('botDelete.busyReason', { name: bot.name, count: active.length, tasks: active.map((x) => x.id).join('、') })}
        </p>
      )}
    </div>
  )
}

/** Group members: everyone in the project team, their state, tap for details. */
export function MemberSheet() {
  const { t } = useTranslation()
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
          {list.map((b) => (
            <li key={b.id}>
              <button onClick={() => openBot(b.id)} className="flex min-h-16 w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-accent">
                <MemberAvatar bot={b} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-medium">{b.name}</span>
                    <Pill tone="neutral">{t(`role.${b.role}`)}</Pill>
                  </div>
                  <p className="truncate text-[13px] text-muted-foreground">
                    {b.activity ?? t(`botStatus.${b.status}`)} · {b.engine}
                  </p>
                </div>
                <StatusDot tone={botStatusTone[b.status]} pulse={b.status === 'working'} />
              </button>
            </li>
          ))}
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
