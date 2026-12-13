import { CurrentProject } from '@/lib/overview'
import { DesktopProjectBar } from '@/components/layout/group-bar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useIsDesktop } from '@/lib/use-desktop'
import { Input } from '@/components/ui/input'
import { BotSlots } from '@/components/space/bot-slots'
import { useSlotSnapshot } from '@/lib/slots'
import { SpaceResources } from '@/components/space/resources'
import { EngineLimit } from '@/components/engine-limit'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { Link, useNavigate } from '@tanstack/react-router'
import { Search, Settings, Ellipsis, Check, Copy, Cpu, Loader2, MemoryStick, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyCommand, EmptyState, PageHeader, Pill, QueryView, Section, StatusDot, TimeAgo, useTimeAgo } from '@/components/common'
import { useCreateInvite, useDeleteSpace, useProjects, useSetSlots, useAllBots, useKnowledge, useTasks } from '@/lib/queries'
import { spaceStateTone } from '@/lib/status'
import type { Space } from '@/lib/types'
import { cn } from '@/lib/utils'

function SpaceUsagePlaceholder() {
  return <p role="status" className="text-sm text-muted-foreground">正在读取空间占用…</p>
}

function SpaceHeader({pid, name, online, onSearch}: {
  pid: string; name: string; online?: number; onSearch: () => void
}) {
  const navigate = useNavigate()
  const tasks = useTasks(pid)
  const knowledge = useKnowledge(pid)
  return <DesktopProjectBar name={name} online={online}
    boardCount={tasks.data?.filter(task => !task.parentId && task.state !== 'canceled').length}
    knowledgeCount={knowledge.data?.docs.length}
    onChange={view => view === 'knowledge'
      ? navigate({to:'/p/$pid/knowledge', params:{pid}})
      : navigate({to:'/p/$pid/group', params:{pid}, search:{tab:view === 'board' ? 'board' : undefined}})}
    actions={<>
      <Button variant="ghost" size="icon-touch" aria-label="搜索项目和智能体" onClick={onSearch}><Search /></Button>
      <Button variant="ghost" size="icon-touch" aria-label="项目设置" render={<Link to="/p/$pid/settings" params={{pid}} />}><Settings /></Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-touch" aria-label="更多" />}><Ellipsis /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => document.getElementById('join-space')?.focus()}>接入空间</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate({to:'/p/$pid/group',params:{pid},search:{tab:'queue'}})}>任务队列</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>}
  />
}

export default function SpacesPage() {
  const { t } = useTranslation()
  const spaces = useSlotSnapshot()
  const projects = useProjects()
  const bots = useAllBots()
  const desktop = useIsDesktop('(min-width: 769px)')
  const current = useContext(CurrentProject)
  const project = projects.data?.find(item => item.id === current) ?? projects.data?.[0]
  const [search, setSearch] = useState<string>()
  const term = desktop ? search?.trim().toLowerCase() : ''
  const visible = projects.data?.filter(item => !term || item.name.toLowerCase().includes(term)
    || bots.data?.some(bot => bot.projectId === item.id && !bot.deleted && bot.name.toLowerCase().includes(term)))
    .sort((a,b) => Number(b.id === project?.id) - Number(a.id === project?.id))
  const focusedSpace = useRef<{ id: string; index: number } | null>(null)
  useLayoutEffect(() => {
    const previous = focusedSpace.current
    if (!previous || !spaces.data || spaces.data.some(s => s.id === previous.id)) return
    focusedSpace.current = null
    if (document.activeElement !== document.body) return
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-remove-space]')
    const next = buttons[Math.min(previous.index, buttons.length - 1)] ?? document.getElementById('join-space')
    next?.focus({ preventScroll: true })
  }, [spaces.data])
  return (
    <div className="min-h-svh">
      {desktop && project ? <SpaceHeader pid={project.id} name={project.name}
        online={bots.data?.filter(b => !b.deleted && b.projectId === project.id && b.status !== 'offline').length}
        onSearch={() => setSearch(search === undefined ? '' : undefined)} />
        : <PageHeader title={t('spaces.title')} subtitle={t('spaces.subtitle')} />}
      <div className="mx-auto max-w-3xl space-y-6 px-3 py-4 lg:px-6">
        <div className="space-y-2">
          {desktop && search !== undefined && <Input autoFocus type="search" value={search} placeholder="搜索项目或智能体" aria-label="搜索项目或智能体" onChange={e => setSearch(e.target.value)} />}
          {visible?.length === 0 && term && <p className="text-sm text-muted-foreground">没有匹配的项目或智能体</p>}
          {visible?.map(project => (
            <BotSlots updatedAt={spaces.dataUpdatedAt} key={project.id} spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name} />
          ))}
        </div>
        <QueryView
          query={spaces}
          loading={<SpaceUsagePlaceholder />}
          empty={<EmptyState title={t('spaces.empty')} detail={t('spaces.emptyDetail')} action={<JoinCommand />} />}
        >
          {(list) => (
            <>
              <ul className="space-y-3">
                {list.map((s, index) => (
                  <li key={s.id} onFocusCapture={() => { focusedSpace.current = { id: s.id, index } }}>
                    <SpaceCard space={s} />
                  </li>
                ))}
              </ul>
              <Section title={t('spaces.join')}>
                <JoinCommand />
              </Section>
            </>
          )}
        </QueryView>
      </div>
    </div>
  )
}

/** Whether the space keeps up with the control plane by itself, and what to do when it cannot. */
function UpdateNote({ space }: { space: Space }) {
  const { t } = useTranslation()
  if (space.updateError) return <p className="text-xs text-warning">{t('spaces.updateFailed', { error: space.updateError })}</p>
  if (space.updating) return <p className="text-xs text-muted-foreground">{t('spaces.updating', { version: space.updating })}</p>
  if (space.state !== 'online' || !space.version) return null
  if (space.selfUpdates && !space.autoUpdate) return <p className="text-xs text-muted-foreground">{t('spaces.autoUpdateOff')}</p>
  if (space.selfUpdates) return null
  const command = `curl -fsSL ${window.location.origin}/install.sh | sh && (systemctl --user restart cadora-space 2>/dev/null || systemctl restart cadora-space 2>/dev/null || launchctl kickstart -k gui/$(id -u)/com.cadora.space)`
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-warning">{t('spaces.needsManualUpdate')}</p>
      <CopyCommand command={command} label={t('spaces.manualUpdateLabel')} />
    </div>
  )
}

function SpaceCard({ space }: { space: Space }) {
  const { t } = useTranslation()
  const projects = useProjects()
  const ago = useTimeAgo()
  const tone = spaceStateTone[space.state]
  return (
    <article className="rounded-xl border bg-card">
      <div className="flex items-center gap-3 p-3">
        <StatusDot tone={tone} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium">{space.name}</p>
          <p className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><Cpu className="size-3.5" />{space.cpu}</span>
            <span className="inline-flex items-center gap-1"><MemoryStick className="size-3.5" />{space.memory || '未知'}</span>
          </p>
        </div>
        <div className="text-right">
          <Pill tone={tone}>{t(`spaceState.${space.state}`)}</Pill>
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
            {space.state === 'online' ? t('spaces.slots', { used: space.running?.length ?? '未知', total: space.slots }) : t('spaces.lastSeen', { time: ago(space.lastSeen) })}
          </p>
        </div>
      </div>
      {space.state === 'online' && <SlotList space={space} />}
      <dl className="space-y-2.5 px-3 pt-1 pb-3 text-[13px]">
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.engines')}</dt>
          <dd className="flex flex-wrap gap-1.5">
            {space.engines.map((e) => (
              <Pill key={e.name} tone={e.state === 'limited' ? 'warning' : 'neutral'}>
                {e.name}
                {e.state === 'ok' && !!e.utilization && <> · {t('spaces.window', { pct: Math.round(e.utilization * 100) })}</>}
                {e.state === 'missing' && <> · {t('spaces.missing')}</>}
              </Pill>
            ))}
          </dd>
        </div>
        {space.engines.filter((e) => e.state === 'limited' || e.resets?.length).map((e) => (
          <EngineLimit key={e.name} spaceId={space.id} engine={e} />
        ))}
        {space.labels.length > 0 && <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.labels')}</dt>
          <dd className="flex flex-wrap gap-1.5">
            {space.labels.map((l) => <span key={l} className="rounded-sm border px-1.5 py-0.5 font-mono text-xs">{l}</span>)}
          </dd>
        </div>}
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.version')}</dt>
          <dd className="min-w-0 flex-1 space-y-1.5">
            <p className="font-mono text-xs break-all">{space.version || '—'}</p>
            <UpdateNote space={space} />
          </dd>
        </div>
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.projects')}</dt>
          <dd>{space.projects.length ? space.projects.map((id) => projects.data?.find((p) => p.id === id)?.name ?? id).join('、') : '—'}</dd>
        </div>
      </dl>
      {space.state === 'offline' && (
        <p className="px-3 pb-3 text-xs text-muted-foreground">
          <TimeAgo at={space.lastSeen} /> 最后在线
        </p>
      )}
      <SpaceResources space={space} />
      <SlotsEditor space={space} />
      <p className="px-3 pb-3 text-xs text-muted-foreground">{t('spaces.dataDir')}</p>
      <RemoveSpace space={space} />
    </article>
  )
}

/** Show running tasks individually and summarize remaining capacity. */
function SlotList({ space }: { space: Space }) {
  const { t } = useTranslation()
  const ago = useTimeAgo()
  const running = space.running
  if (!running) return null
  const free = Math.max(space.slots - running.length, 0)
  return (
    <ul className="mx-3 mb-3 space-y-2 lg:space-y-1" aria-label={t('spaces.slots', { used: running.length, total: space.slots })}>
      {running.map((r) => (
        <li key={r.runId}>
          <Link
            to="/p/$pid/task/$tid"
            params={{ pid: r.projectId, tid: r.taskId }}
            className={cn('task-card flex min-h-11 items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px]', r.stalled ? 'border-warning/50 bg-warning/5' : 'border-primary/30 bg-primary/5')}
          >
            <span className="font-mono text-xs font-medium">{r.taskId}</span>
            <span className="min-w-0 flex-1 truncate">{r.title}</span>
            <span className={cn('shrink-0 text-xs', r.stalled ? 'text-warning' : 'text-muted-foreground')}>
              {r.stalled ? t('spaces.slotStalled', { time: ago(r.lastActivity) }) : t('spaces.slotActive', { time: ago(r.lastActivity) })}
            </span>
          </Link>
        </li>
      ))}
      {free > 0 && (
        <li className="flex min-h-11 items-center rounded-lg border border-dashed px-3 text-[13px] text-muted-foreground tabular-nums">
          {free === 1 ? t('spaces.slotFree') : t('spaces.slotsFree', { count: free })}
        </li>
      )}
    </ul>
  )
}

/** The range a slot count may take, and a message when the value is outside it ('' when it is fine). */
function slotsProblem(value: string, maxSlots: number, t: TFunction) {
  const n = Number(value)
  if (value.trim() === '' || !Number.isInteger(n) || n < 1) return t('spaces.slotsRange', { max: maxSlots })
  if (n > maxSlots) return t('spaces.slotsTooMany', { max: maxSlots })
  return ''
}

function SlotsEditor({ space }: { space: Space }) {
  const { t } = useTranslation()
  const setSlots = useSetSlots()
  const [value, setValue] = useState<string | null>(null)
  const maxSlots = space.maxSlots ?? 16
  const recommended = space.recommendedSlots ?? 1
  if (value === null) {
    return (
      <div className="flex items-center gap-3 border-t px-3 py-2">
        <span className="w-14 shrink-0 text-[13px] text-muted-foreground">{t('spaces.slotsLabel')}</span>
        <span className="flex-1 text-[15px] tabular-nums">{space.slots}</span>
        <Button variant="ghost" size="touch" onClick={() => setValue(String(space.slots))}>{t('spaces.slotsEdit')}</Button>
      </div>
    )
  }
  const problem = slotsProblem(value, maxSlots, t)
  return (
    <form
      className="space-y-2 border-t px-3 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (problem) return
        setSlots.mutate(
          { id: space.id, slots: Number(value) },
          {
            onSuccess: () => {
              toast.success(t('spaces.slotsSaved', { name: space.name, slots: Number(value) }))
              setValue(null)
            },
            onError: (err) => toast.error(err.message),
          },
        )
      }}
    >
      <label htmlFor={`slots-${space.id}`} className="text-[13px] text-muted-foreground">{t('spaces.slotsLabel')}</label>
      <div className="flex gap-2">
        <input
          id={`slots-${space.id}`}
          type="number"
          inputMode="numeric"
          min={1}
          max={maxSlots}
          step={1}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!!problem}
          aria-describedby={`slots-hint-${space.id}`}
          className="h-11 w-24 rounded-lg border bg-card px-3 text-[15px] tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        />
        <Button type="submit" size="touch" disabled={!!problem || setSlots.isPending}>{t('spaces.slotsSave')}</Button>
        <Button type="button" variant="ghost" size="touch" onClick={() => setValue(null)}>{t('spaces.keep')}</Button>
      </div>
      <p id={`slots-hint-${space.id}`} className="text-xs text-muted-foreground">
        {t('spaces.slotsHint', { reco: recommended, max: maxSlots, cpu: space.cpu || '—', memory: space.memory || '—' })}
        {recommended !== Number(value) && (
          <button type="button" className="ml-1 text-primary underline-offset-4 hover:underline" onClick={() => setValue(String(recommended))}>
            {t('spaces.slotsUseReco')}
          </button>
        )}
      </p>
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
    </form>
  )
}

function RemoveSpace({ space }: { space: Space }) {
  const { t } = useTranslation()
  const remove = useDeleteSpace()
  const [step, setStep] = useState<'idle' | 'confirming' | 'cancelled'>('idle')
  return (
    <div className="mx-3 mt-3 border-t py-4">
      {step !== 'confirming' ? (
        <Button data-remove-space autoFocus={step === 'cancelled'} variant="destructive" size="touch" onClick={() => setStep('confirming')}>
          <Trash2 data-icon="inline-start" />
          {t('spaces.remove')}
        </Button>
      ) : (
        <div
          role="group"
          aria-labelledby={`remove-title-${space.id}`}
          aria-describedby={`remove-hint-${space.id}`}
          className="space-y-2 rounded-xl border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-card p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !remove.isPending) setStep('cancelled')
          }}
        >
          <p id={`remove-title-${space.id}`} className="font-medium [overflow-wrap:anywhere]">{t('spaces.removeTitle', { name: space.name })}</p>
          <p id={`remove-hint-${space.id}`} className="text-[13px] leading-relaxed text-muted-foreground">{t('spaces.removeHint')}</p>
          <div className="flex justify-end gap-2 pt-2">
            <Button autoFocus variant="ghost" size="touch" disabled={remove.isPending} onClick={() => setStep('cancelled')}>
              {t('spaces.keep')}
            </Button>
            <Button
              variant="destructive"
              size="touch"
              disabled={remove.isPending}
              aria-busy={remove.isPending}
              onClick={() =>
                remove.mutate(space.id, {
                  onSuccess: () => toast.success(t('spaces.removed', { name: space.name })),
                  onError: (err) => toast.error(err.message),
                })
              }
            >
              {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 data-icon="inline-start" />}
              {t('spaces.removeConfirm')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function JoinCommand() {
  const { t } = useTranslation()
  const invite = useCreateInvite()
  const [copied, setCopied] = useState(false)
  const cmd = invite.data?.command
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 text-left">
      {!cmd ? (
        <Button id="join-space" variant="outline" size="touch" disabled={invite.isPending} aria-busy={invite.isPending} onClick={() => invite.mutate()}>
          {invite.isPending ? <Loader2 className="animate-spin" /> : <Plus data-icon="inline-start" />}
          {t('spaces.makeInvite')}
        </Button>
      ) : (
        <>
          <p className="text-[13px] text-muted-foreground">{t('spaces.joinHint')}</p>
          <div className="flex items-stretch gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs whitespace-nowrap select-text">{cmd}</code>
            <Button
              variant="outline"
              size="icon-touch"
              aria-label={copied ? t('spaces.copied') : t('spaces.copy')}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(cmd)
                } catch {
                  /* clipboard may be blocked; the command stays visible to copy by hand */
                }
                setCopied(true)
                setTimeout(() => setCopied(false), 1800)
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('spaces.inviteHint')}</p>
          {invite.data?.manual && (
            <>
              <p className="text-[13px] text-muted-foreground">{t('spaces.thenRun')}</p>
              <code className="block overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs whitespace-nowrap select-text">{invite.data.manual}</code>
            </>
          )}
        </>
      )}
    </div>
  )
}
