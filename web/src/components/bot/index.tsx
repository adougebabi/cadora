import { AvatarBuilder } from './avatar-builder'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMatch, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronRight, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Action, Card, Chip, Control, Field, SwitchField } from '@/components/patterns'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Pill, StatusDot, TimeAgo } from '@/components/common'
import { MemberAvatar } from './avatar'
import { botStatusTone } from '@/lib/status'
import { useAllBots, useEngines, useTasks, useUpdateBot } from '@/lib/queries'
import { unavailable } from '@/lib/types'
import { instanceStatus } from '@/lib/types'
import { EngineBinding } from './engine-binding'
import { useBotBinding, useUi } from '@/store/ui'
import type { Bot, TaskSize } from '@/lib/types'
import { BotQuotaCard } from '@/components/quota'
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
  const openId = useUi((s) => s.botSheet)
  const openBot = useUi((s) => s.openBot)
  const openMembers = useUi((s) => s.openMembers)
  const id = settingsBot || openId
  const bots = useAllBots(!!id)
  const bot = bots.data?.find(b => b.id === id && (!settingsBot || b.projectId === settings?.params.pid))
  const close = () => {
    if (settingsBot) void navigate({ search: ({ avatar }) => ({ avatar }), replace: true })
    openBot(null)
  }
  return (
    <Sheet open={!!bot || (!!id && !bots.data)} onOpenChange={(o) => !o && close()}>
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
        {bot ? <BotDetail key={bot.id} bot={bot} onClose={close} onNavigate={() => { openBot(null); openMembers(null) }} /> : <SheetTitle className="sr-only">{t('bot.title')}</SheetTitle>}
      </SheetContent>
    </Sheet>
  )
}

function EnginePreferences({ bot }: { bot: Bot }) {
  const { t } = useTranslation()
  const engines = useEngines()
  const update = useUpdateBot()
  const pm = bot.role === 'pm'
  // PM talks through an API engine instance only; it cannot run a coding CLI.
  const list = (engines.data ?? []).filter(e => !pm || e.instance)
  const levels = bot.levels ?? []
  const toggleLevel = (l: TaskSize) => {
    const next = levels.includes(l) ? levels.filter((x) => x !== l) : [...levels, l]
    update.mutate({ id: bot.id, patch: { levels: next } }, { onSuccess: () => toast.success(t('settings.saved')), onError: (e) => toast.error(e.message) })
  }
  return (
    <Card>
      {(bot.role === 'dev' || bot.role === 'design' || pm) && (
        <Field id={`fallback-${bot.id}`} label={t('bot.fallback')} hint={t('bot.fallbackHint')}>
          <Control kind="select" native
            value={bot.fallbackEngine ?? ''}
            disabled={update.isPending}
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
      {!pm && <TierTable key={bot.id + ':' + bot.engineKey} bot={bot} engine={list.find(e => e.key === bot.engineKey)} />}
    </Card>
  )
}

/** What a bot's engine is called: an API engine instance by its name, not its engine account ("API 引擎#3"). */
function useEngineName() {
  const engines = useEngines()
  return (b: Bot) => (b.engineKey?.startsWith('api:') && engines.data?.find(e => e.key === b.engineKey)?.instance?.name) || b.engine
}

function BotDetail({ bot, onClose, onNavigate }: { bot: Bot; onClose: () => void; onNavigate: () => void }) {
  const { t } = useTranslation()
  const engineName = useEngineName()
  const update = useUpdateBot()
  const tasks = useTasks(bot.projectId)
  const navigate = useNavigate()
  const binding = useBotBinding(bot)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(bot.name)
  useEffect(() => setName(bot.name), [bot.name])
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
            <Control kind="input" aria-label={t('bot.name')} autoFocus maxLength={16} value={name} onChange={(e) => setName(e.target.value)} />
            <Action type="submit" variant="primary" busy={update.isPending}>{t('bot.save')}</Action>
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
              {t(`role.${bot.role}`)}
              {!binding.spaceId && ` · ${engineName(bot) || t('bot.noModel')}`}
              {binding.engineKey === (bot.engineKey ?? '') && bot.model ? ` · ${bot.model}` : ''}
            </SheetDescription>
          </div>
        )}
      </div>

      <EngineBinding bot={bot} onClose={onNavigate} />

      <AvatarBuilder bot={bot} />
      <EnginePreferences bot={bot} />
      {(bot.role !== 'pm' || bot.engineKey === 'api') && <BotQuotaCard key={bot.engine} bot={bot} />}
      {bot.role === 'pm' && !bot.deleted && <ReviewHours projectId={bot.projectId} />}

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
              onNavigate()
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
        <div className="flex min-h-12 items-center gap-3 px-3">
          <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.cost')}</dt>
          <dd className="tabular-nums">${bot.costToday.toFixed(2)}</dd>
        </div>
        <div className="flex min-h-12 items-center gap-3 px-3">
          <dt className="w-16 shrink-0 text-[13px] text-muted-foreground">{t('bot.lastSeen')}</dt>
          <dd><TimeAgo at={bot.lastSeen} className="text-[15px] text-foreground" /></dd>
        </div>
      </dl>
      <SwitchField id={`detail-bot-enabled-${bot.id}`} label={t('bot.enabled')}
        checked={bot.enabled} disabled={bot.deleted}
        onCheckedChange={(enabled) => update.mutate({ id: bot.id, patch: { enabled } })} />
      {!bot.deleted && bot.role !== 'pm' && <DeleteBotBlock bot={bot} onClose={onClose} />}
    </div>
  )
}

/** Delete at the bottom of the sheet: the confirm / blocked step opens in place. */
function DeleteBotBlock({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const { t } = useTranslation()
  const { active } = useBotWork(bot)
  const flow = useDeleteFlow(bot, onClose)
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
                    {b.activity ?? t(`botStatus.${b.status}`)} · {engineName(b) || t('bot.noModel')}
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
