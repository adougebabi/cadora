import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { NavigationMenu } from '@/components/layout/menu'
import { CurrentProject } from '@/lib/overview'
import { useIsDesktop } from '@/lib/use-desktop'
import { BotSlots, MobileBotSlots } from '@/components/space/bot-slots'
import { useSlotSnapshot } from '@/lib/slots'
import { SpaceResources } from '@/components/space/resources'
import { EngineImpact, EngineLimit, EngineLog } from '@/components/engine-limit'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { Link } from '@tanstack/react-router'
import { Settings, Check, CircleOff, Copy, Cpu, ListFilter, Loader2, MemoryStick, Pause, Plus, Radio, Server, Trash2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { CopyCommand, QueryView, useTimeAgo } from '@/components/common'
import { useCreateInvite, useDeleteSpace, useProjects, useSetSlots, useAllBots } from '@/lib/queries'
import type { Space, SpaceState } from '@/lib/types'
import { cn } from '@/lib/utils'

function SpaceUsagePlaceholder() {
  return <p role="status" className="text-sm text-muted-foreground">正在读取空间占用…</p>
}

const spaceStates = ['online', 'offline', 'disabled'] as const

export default function SpacesPage() {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
  // Polled every 3 s so slot counts fall back within seconds of a run ending (same source as the sidebar).
  const spaces = useSlotSnapshot()
  const projects = useProjects()
  const bots = useAllBots()
  const current = useContext(CurrentProject)
  const [filter, setFilter] = useState<SpaceState>()
  const filterGroup = useRef<HTMLDivElement>(null)
  const visible = projects.data && [...projects.data].sort((a, b) => Number(b.id === current) - Number(a.id === current))
  const focusedSpace = useRef<{ id: string; index: number } | null>(null)
  useLayoutEffect(() => {
    const previous = focusedSpace.current
    if (!previous || !spaces.data || spaces.data.some(s => s.id === previous.id)) return
    focusedSpace.current = null
    if (document.activeElement !== document.body) return
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-remove-space]')
    const next = buttons[Math.min(previous.index, buttons.length - 1)]
      ?? filterGroup.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?? document.getElementById('join-space')
    next?.focus({ preventScroll: true })
  }, [spaces.data])
  return (
    <div className="space-management min-h-svh max-[769px]:relative">
      {desktop ? (
        <DesktopPageHeader title={t('spaces.title')} subtitle={null}
          actions={
            <Button variant="ghost" size="icon-touch" aria-label="用户设置" render={<Link to="/settings" />}>
              <Settings />
            </Button>
          }
        />
      ) : <MobilePageHeader title={`cadora · ${t('spaces.title')}`}
        subtitle={spaces.data ? `${spaces.data.length} 个空间` : spaces.isError ? '读取空间失败' : '正在读取空间…'}
        actions={
          <>
            <NavigationMenu />
            <Button variant="ghost" size="icon-touch" aria-label="用户设置" render={<Link to="/settings" />}>
              <Settings />
            </Button>
          </>
        }
      />}
      <div className="space-content mx-auto grid gap-(--ui-space-24) py-(--ui-space-24)">
        <QueryView
          query={spaces}
          loading={<SpaceUsagePlaceholder />}
          empty={
            <section className="space-empty space-empty-page" aria-labelledby="space-empty-title">
              <Server className="space-empty-outline" strokeWidth={1.25} aria-hidden />
              <h2 id="space-empty-title" className="space-title">{t('spaces.empty')}</h2>
              <p>接入一台机器，为智能体提供开发与验收槽位。</p>
              <JoinCommand />
            </section>
          }
        >
          {(list) => {
            const filtered = filter ? list.filter(space => space.state === filter) : list
            return <>
              <section aria-labelledby="space-list-title" className="grid gap-(--ui-space-12)">
                <div className="flex flex-wrap items-center justify-between gap-(--ui-space-12)">
                  <h2 id="space-list-title" className="space-title">已接入空间</h2>
                  <JoinCommand />
                </div>
                <div ref={filterGroup} className="flex flex-wrap gap-(--ui-space-4)" role="group" aria-label="空间状态筛选">
                  {([undefined, ...spaceStates] as const).map(state => (
                    <Button key={state ?? 'all'} type="button" variant="outline" aria-pressed={filter === state}
                      className="space-control space-secondary space-chip" onClick={() => setFilter(state === filter ? undefined : state)}>
                      {filter === state && <Check aria-hidden />}
                      {state ? t(`spaceState.${state}`) : '全部'}
                    </Button>
                  ))}
                </div>
                {filtered.length ? (
                  <ul className="grid gap-(--ui-space-20)">
                    {filtered.map((s, index) => (
                      <li key={s.id} onFocusCapture={() => { focusedSpace.current = { id: s.id, index } }}>
                        <SpaceCard space={s} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="space-empty space-empty-block">
                    <span className="space-empty-icon"><ListFilter className="size-5" aria-hidden /></span>
                    <h3 className="space-empty-heading" role="status">没有符合条件的空间</h3>
                    <Button type="button" variant="outline" className="space-control space-secondary" onClick={() => {
                      setFilter(undefined)
                      filterGroup.current?.querySelector('button')?.focus()
                    }}>重置筛选</Button>
                  </div>
                )}
              </section>
              <section aria-label="项目槽位" className="grid gap-(--ui-space-8)">
                {visible?.map(project => desktop ? (
                  <BotSlots updatedAt={spaces.dataUpdatedAt} key={project.id} spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name} />
                ) : (
                  <div key={project.id} className="flex flex-wrap items-center justify-between gap-x-(--ui-space-8)">
                    <h2 className="min-w-0 truncate text-(length:--ui-text-2) font-medium">{project.name}</h2>
                    <MobileBotSlots allowPageScroll spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name} />
                  </div>
                ))}
              </section>
            </>
          }}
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
  const StateIcon = space.state === 'online' ? Radio : space.state === 'offline' ? CircleOff : Pause
  return (
    <article aria-labelledby={`space-name-${space.id}`}>
      <Card className="space-card">
        <div className="flex flex-wrap items-start justify-between gap-(--ui-space-12)">
          <div className="min-w-0 flex-1">
            <h3 id={`space-name-${space.id}`} className="space-title break-words">{space.name}</h3>
            <p className="space-meta mt-(--ui-space-4) flex flex-wrap items-center gap-x-(--ui-space-12) gap-y-(--ui-space-4)">
              <span className="inline-flex items-center gap-(--ui-space-4)"><Cpu className="size-3.5" aria-hidden />{space.cpu || '未知'}</span>
              <span className="inline-flex items-center gap-(--ui-space-4)"><MemoryStick className="size-3.5" aria-hidden />{space.memory || '未知'}</span>
            </p>
          </div>
          <div className="text-right">
            <Badge variant="secondary" className="space-badge" data-online={space.state === 'online' || undefined}>
              <span className="space-badge-icon"><StateIcon aria-hidden /></span>
              {t(`spaceState.${space.state}`)}
            </Badge>
            <p className="space-meta mt-(--ui-space-4)">
              {space.state === 'online' ? t('spaces.slots', { used: space.slotsUsed ?? '未知', total: space.slots }) : space.lastSeen > 0 ? t('spaces.lastSeen', { time: ago(space.lastSeen) }) : '暂无在线记录'}
            </p>
          </div>
        </div>
        {space.state === 'online' && <SlotList space={space} />}
        <SlotsEditor space={space} />
        <dl className="grid gap-(--ui-space-8)">
          <div className="flex gap-3">
            <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.engines')}</dt>
            <dd className="flex min-w-0 flex-wrap gap-(--ui-space-4)">
              {!space.engines.length && <span className="text-muted-foreground">暂无引擎</span>}
              {space.engines.map((e) => (
                <Badge key={e.instanceId ?? e.name} variant="secondary" className="space-badge">
                  {e.state === 'limited' && <TriangleAlert aria-hidden />}
                  {e.state === 'missing' && <CircleOff aria-hidden />}
                  {e.name}
                  {e.state === 'ok' && e.utilization != null && <> · {t('spaces.window', { pct: Math.round(e.utilization * 100) })}</>}
                  {e.state === 'limited' && ' · 受限'}
                  {e.state === 'missing' && <> · {t('spaces.missing')}</>}
                </Badge>
              ))}
            </dd>
          </div>
          {space.engines.filter((e) => e.state === 'limited').map((e) => (
            <EngineLimit key={e.name} spaceId={space.id} engine={e} />
          ))}
          <EngineLog space={space} />
          {space.labels.length > 0 && <div className="flex gap-3">
            <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.labels')}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {space.labels.map((l) => <span key={l} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">{l}</span>)}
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
        <SpaceResources space={space} />
        <p className="space-meta">{t('spaces.dataDir')}</p>
        <RemoveSpace space={space} />
      </Card>
    </article>
  )
}

/** Show running tasks individually and summarize remaining capacity. */
function SlotList({ space }: { space: Space }) {
  const { t } = useTranslation()
  const ago = useTimeAgo()
  // Running includes merges, which have their own capacity.
  const known = space.running
  const running = known ?? []
  const free = known && space.slotsUsed != null ? Math.max(space.slots - space.slotsUsed, 0) : 0
  return (
    <ul className="grid gap-(--ui-space-4)" aria-label={t('spaces.slots', { used: space.slotsUsed ?? '未知', total: space.slots })}>
      {running.map((r) => (
        <li key={r.runId}>
          <Link
            to="/p/$pid/task/$tid"
            params={{ pid: r.projectId, tid: r.taskId }}
            className={cn('space-slot flex min-h-(--space-control-height) items-center gap-(--ui-space-8) px-(--ui-space-12) py-(--ui-space-4)', r.stalled && 'text-warning')}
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
        <li className="space-slot flex min-h-(--space-control-height) items-center px-(--ui-space-12)">
          {free === 1 ? t('spaces.slotFree') : t('spaces.slotsFree', { count: free })}
        </li>
      )}
      {space.engines.filter(e => e.state === 'limited' && e.affectedCount).map(e => (
        <li key={e.name} className="px-3 py-0.5"><EngineImpact engine={e} count={e.affectedCount} /></li>
      ))}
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
  const editButton = useRef<HTMLButtonElement>(null)
  const close = () => {
    setValue(null)
    requestAnimationFrame(() => editButton.current?.focus())
  }
  const maxSlots = space.maxSlots ?? 16
  const recommended = space.recommendedSlots ?? 1
  if (value === null) {
    return (
      <div className="flex items-center gap-(--ui-space-12)">
        <span className="flex-1">{t('spaces.slotsLabel')} <strong className="font-medium">{space.slots}</strong></span>
        <Button ref={editButton} type="button" variant="ghost" className="space-control space-ghost space-pill"
          onClick={() => setValue(String(space.slots))}>调整槽位</Button>
      </div>
    )
  }
  const problem = slotsProblem(value, maxSlots, t)
  return (
    <form
      className="space-inset grid gap-(--ui-space-8) p-(--ui-space-12)"
      onSubmit={(e) => {
        e.preventDefault()
        if (problem || setSlots.isPending) return
        setSlots.mutate(
          { id: space.id, slots: Number(value) },
          {
            onSuccess: () => {
              toast.success(t('spaces.slotsSaved', { name: space.name, slots: Number(value) }))
              close()
            },
            onError: (err) => toast.error(err.message),
          },
        )
      }}
    >
      <div className="grid justify-items-start gap-(--ui-space-4)">
        <label htmlFor={`slots-${space.id}`} className="space-meta">{t('spaces.slotsLabel')}</label>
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
          className="space-number w-24 px-(--ui-space-8) tabular-nums"
        />
      </div>
      <p id={`slots-hint-${space.id}`} className="space-meta max-w-[60ch]">
        {t('spaces.slotsHint', { reco: recommended, max: maxSlots, cpu: space.cpu || '—', memory: space.memory || '—' })}
        {recommended !== Number(value) && (
          <Button type="button" variant="ghost" className="space-control space-ghost ms-(--ui-space-4)" onClick={() => setValue(String(recommended))}>应用建议值</Button>
        )}
      </p>
      {problem && <p role="alert" className="space-error space-meta">{problem}</p>}
      <div className="mt-(--ui-space-16) flex flex-wrap justify-end gap-(--ui-space-8)">
        <Button type="button" variant="ghost" className="space-control space-ghost" disabled={setSlots.isPending} onClick={close}>{t('spaces.keep')}</Button>
        <Button type="submit" className="space-control space-save" disabled={!!problem || setSlots.isPending} aria-busy={setSlots.isPending}>
          {setSlots.isPending && <Loader2 className="animate-spin" aria-hidden />}保存槽位
        </Button>
      </div>
    </form>
  )
}

function RemoveSpace({ space }: { space: Space }) {
  const { t } = useTranslation()
  const remove = useDeleteSpace()
  const [step, setStep] = useState<'idle' | 'confirming' | 'cancelled'>('idle')
  return (
    <div>
      {step !== 'confirming' ? (
        <Button data-remove-space autoFocus={step === 'cancelled'} variant="destructive" className="space-control space-danger" onClick={() => setStep('confirming')}>
          <Trash2 aria-hidden />
          {t('spaces.remove')}
        </Button>
      ) : (
        <div
          role="group"
          aria-labelledby={`remove-title-${space.id}`}
          aria-describedby={`remove-hint-${space.id}`}
          className="space-inset grid gap-(--ui-space-8) p-(--ui-space-12)"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !remove.isPending) setStep('cancelled')
          }}
        >
          <p id={`remove-title-${space.id}`} className="font-medium [overflow-wrap:anywhere]">{t('spaces.removeTitle', { name: space.name })}</p>
          <p id={`remove-hint-${space.id}`} className="space-meta max-w-[60ch]">{t('spaces.removeHint')}</p>
          <div className="flex justify-between gap-(--ui-space-8)">
            <Button
              variant="destructive"
              className="space-control space-danger"
              disabled={remove.isPending}
              aria-busy={remove.isPending}
              onClick={() =>
                remove.mutate(space.id, {
                  onSuccess: () => toast.success(t('spaces.removed', { name: space.name })),
                  onError: (err) => toast.error(err.message),
                })
              }
            >
              {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 aria-hidden />}
              {t('spaces.removeConfirm')}
            </Button>
            <Button autoFocus variant="ghost" className="space-control space-ghost" disabled={remove.isPending} onClick={() => setStep('cancelled')}>
              {t('spaces.keep')}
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
    <div className={cn('space-join grid justify-items-start gap-(--ui-space-12) text-start', cmd && 'space-inset p-(--ui-space-12)')}>
      {invite.isError && <p role="alert" className="text-sm text-destructive">{invite.error.message}</p>}
      {!cmd ? (
        <Button id="join-space" className="space-control" disabled={invite.isPending} aria-busy={invite.isPending} onClick={() => invite.mutate()}>
          {invite.isPending ? <Loader2 className="animate-spin" /> : <Plus aria-hidden />}
          {t('spaces.makeInvite')}
        </Button>
      ) : (
        <>
          <p className="text-[13px] text-muted-foreground">{t('spaces.joinHint')}</p>
          <div className="flex w-full min-w-0 items-stretch gap-(--ui-space-8)">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs whitespace-nowrap select-text">{cmd}</code>
            <Button
              variant="outline"
              className="space-control space-secondary"
              aria-label={copied ? t('spaces.copied') : t('spaces.copy')}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(cmd)
                } catch {
                  toast.error('复制失败，请手动选择并复制命令')
                  return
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
              <code className="block max-w-full overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs whitespace-nowrap select-text">{invite.data.manual}</code>
            </>
          )}
        </>
      )}
    </div>
  )
}
