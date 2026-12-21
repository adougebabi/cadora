import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { PageContainer } from '@/components/layout/page-container'
import { CurrentProject } from '@/lib/overview'
import { useIsDesktop } from '@/lib/use-desktop'
import { BotSlots, MobileBotSlots } from '@/components/space/bot-slots'
import { useSlotSnapshot } from '@/lib/slots'
import { SpaceResources } from '@/components/space/resources'
import { SpaceEngineBindings } from '@/components/space/engine-bindings'
import { EngineImpact, EngineLimit, EngineLog } from '@/components/engine-limit'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { Link } from '@tanstack/react-router'
import { Settings, Check, Copy, Cpu, Lightbulb, MemoryStick, Plus, Trash2 } from 'lucide-react'
import { CopyCommand, QueryView, useTimeAgo } from '@/components/common'
import { Action, ActionRow, Badge, Card, Control, EmptyState, Field, Inset, ListRow, Text } from '@/components/patterns'
import { ButtonPreview } from '@/components/patterns/button-preview'
import { useCreateInvite, useDeleteSpace, useProjects, useSetSlots, useAllBots } from '@/lib/queries'
import { formatBytes, hasByteCount } from '@/lib/utils'
import { spaceStateTone } from '@/lib/status'
import type { Bot, Space } from '@/lib/types'

function SpaceUsagePlaceholder() {
  return <p role="status" className="text-sm text-muted-foreground">正在读取空间占用…</p>
}

export default function SpacesPage() {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
  // Polled every 3 s so slot counts fall back within seconds of a run ending (same source as the sidebar).
  const spaces = useSlotSnapshot()
  const projects = useProjects()
  // Binding availability can change when a space reports its engines.
  const bots = useAllBots(true, 3000)
  const current = useContext(CurrentProject)
  const visible = projects.data && [...projects.data].sort((a, b) => Number(b.id === current) - Number(a.id === current))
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
    <div className="min-h-full bg-[var(--ui-surface-1)]">
      {desktop ? (
        <DesktopPageHeader className="sticky top-0 z-20" project="cadora" title={t('spaces.title')} subtitle="智能体槽位与空间资源"
          actions={
            <Action variant="ghost" iconOnly nativeButton={false} aria-label="用户设置" render={<Link to="/settings" />}>
              <Settings />
            </Action>
          }
        />
      ) : <MobilePageHeader title={`cadora · ${t('spaces.title')}`}
        subtitle={spaces.data ? `${spaces.data.length} 个空间` : spaces.isError ? '读取空间失败' : '正在读取空间…'}
        actions={
          <Action variant="ghost" iconOnly nativeButton={false} aria-label="用户设置" render={<Link to="/settings" />}>
            <Settings />
          </Action>
        }
      />}
      <PageContainer variant="wide" className="space-y-6">
        {spaces.data && <SpaceSummary spaces={spaces.data} />}
        <div className="space-y-2">
          {visible?.map(project => desktop ? (
            <BotSlots updatedAt={spaces.dataUpdatedAt} key={project.id} spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name} />
          ) : (
            <div key={project.id} className="flex flex-wrap items-center justify-between gap-x-2">
              <h2 className="min-w-0 truncate text-sm font-medium">{project.name}</h2>
              <MobileBotSlots allowPageScroll standardAction spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name} />
            </div>
          ))}
        </div>
        <QueryView
          query={spaces}
          loading={<SpaceUsagePlaceholder />}
          empty={<JoinCommand empty />}
        >
          {(list) => (
            <>
              <ul className="space-y-5">
                {list.map((s, index) => (
                  <li key={s.id} onFocusCapture={() => { focusedSpace.current = { id: s.id, index } }}>
                    <SpaceCard space={s} bots={bots.data} botsError={bots.isError} buttonPreview={index === 0} />
                  </li>
                ))}
              </ul>
              <aside className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-(--ui-radius-control) border border-dashed bg-card px-3 py-2">
                <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-muted-foreground">
                  <Lightbulb className="mt-1 size-4 shrink-0 text-warning-ink" aria-hidden />
                  <span>系统定期为空间体检，统计磁盘资源与工作目录用量。</span>
                </p>
                <Action variant="ghost" size="compact" onClick={() => document.getElementById('join-space-section')?.focus()}>
                  {t('spaces.join')}
                </Action>
              </aside>
              <Card as="section" width="wide" heading={t('spaces.join')} id="join-space-section" tabIndex={-1}>
                <JoinCommand />
              </Card>
            </>
          )}
        </QueryView>
      </PageContainer>
    </div>
  )
}

function spaceActivity(space: Space) {
  if (space.state !== 'online') return undefined
  if (space.running?.length || space.slotsUsed > 0) return 'running'
  if (space.running || space.slotsUsed === 0) return 'idle'
}

function SpaceSummary({ spaces }: { spaces: Space[] }) {
  const online = spaces.filter(space => space.state === 'online')
  const activity = online.map(spaceActivity)
  const running = activity.filter(state => state === 'running').length
  const idle = activity.filter(state => state === 'idle').length
  const activityReported = running + idle === online.length
  const reported = online.flatMap(space => hasByteCount(space.diskFreeBytes) ? [space.diskFreeBytes] : [])
  const free = reported.reduce((total, bytes) => total + bytes, 0)

  return (
    <dl aria-label="空间概况" className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-muted-foreground tabular-nums">
      <div className="flex items-baseline gap-1">
        <dt>运行中空间</dt><dd className="font-medium text-foreground">{activityReported ? `${running} 个` : '等待槽位上报'}</dd>
      </div>
      <div className="flex items-baseline gap-1">
        <dt>空闲空间</dt><dd className="font-medium text-foreground">{activityReported ? `${idle} 个` : '等待槽位上报'}</dd>
      </div>
      <div className="flex flex-wrap items-baseline gap-1">
        <dt>磁盘剩余</dt>
        <dd className="font-medium text-foreground">{reported.length ? formatBytes(free) : online.length ? '尚未收到上报' : '暂无在线空间'}</dd>
        {reported.length > 0 && reported.length < online.length && <dd className="text-xs">（{reported.length} 个空间已上报）</dd>}
      </div>
    </dl>
  )
}

/** Whether the space keeps up with the control plane by itself, and what to do when it cannot. */
function UpdateNote({ space }: { space: Space }) {
  const { t } = useTranslation()
  if (space.updateError) return <p className="text-xs text-warning-ink">{t('spaces.updateFailed', { error: space.updateError })}</p>
  if (space.updating) return <p className="text-xs text-muted-foreground">{t('spaces.updating', { version: space.updating })}</p>
  if (space.state !== 'online' || !space.version) return null
  if (space.selfUpdates && !space.autoUpdate) return <p className="text-xs text-muted-foreground">{t('spaces.autoUpdateOff')}</p>
  if (space.selfUpdates) return null
  const command = `curl -fsSL ${window.location.origin}/install.sh | sh && (systemctl --user restart cadora-space 2>/dev/null || systemctl restart cadora-space 2>/dev/null || launchctl kickstart -k gui/$(id -u)/com.cadora.space)`
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-warning-ink">{t('spaces.needsManualUpdate')}</p>
      <CopyCommand command={command} label={t('spaces.manualUpdateLabel')} />
    </div>
  )
}

function SpaceCard({ space, bots, botsError, buttonPreview }: { space: Space; bots?: Bot[]; botsError: boolean; buttonPreview: boolean }) {
  const { t } = useTranslation()
  const projects = useProjects()
  const ago = useTimeAgo()
  const tone = spaceStateTone[space.state]
  return (
    <Card
      width="wide"
      heading={<span className="[overflow-wrap:anywhere]">{space.name}</span>}
      meta={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Badge tone={tone} dot>{t(`spaceState.${space.state}`)}</Badge>
          <Text kind="meta" numeric>
            {space.state === 'online' ? (space.slotsUsed != null ? t('spaces.slots', { used: space.slotsUsed, total: space.slots }) : `槽位上限 ${space.slots}`) : space.lastSeen > 0 ? t('spaces.lastSeen', { time: ago(space.lastSeen) }) : '暂无在线记录'}
          </Text>
          {space.cpu && <span className="inline-flex items-center gap-1"><Cpu className="size-3.5" />{space.cpu}</span>}
          {space.memory && <span className="inline-flex items-center gap-1"><MemoryStick className="size-3.5" />{space.memory}</span>}
        </span>
      }
    >
      {space.state === 'online' && <SlotList space={space} />}
      <div className="grid min-w-0 grid-cols-1 gap-5 border-t pt-4 min-[900px]:grid-cols-2">
        <SpaceEngineBindings space={space} bots={bots} botsError={botsError} />
        <div className="min-w-0 space-y-3 border-t pt-4 min-[900px]:border-t-0 min-[900px]:pt-0">
          <SpaceResources space={space} />
        </div>
      </div>
      <dl className="space-y-3">
        {space.engines.filter((e) => e.state === 'limited').map((e) => (
          <EngineLimit key={e.name} spaceId={space.id} engine={e} standardAction />
        ))}
        <EngineLog space={space} />
        {space.labels.length > 0 && <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-muted-foreground">{t('spaces.labels')}</dt>
          <dd className="flex flex-wrap gap-1">
            {space.labels.map((l) => <Badge key={l} tone="neutral">{l}</Badge>)}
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
          <dd className="min-w-0 [overflow-wrap:anywhere]">{space.projects.length ? space.projects.map((id) => projects.data?.find((p) => p.id === id)?.name ?? id).join('、') : '—'}</dd>
        </div>
      </dl>
      <SlotsEditor space={space} />
      <Text kind="meta" render={<p />}>{t('spaces.dataDir')}</Text>
      <RemoveSpace space={space} />
      {buttonPreview && <ButtonPreview variants={['danger']} />}
    </Card>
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
    <ul className="space-y-1" aria-label={space.slotsUsed != null ? t('spaces.slots', { used: space.slotsUsed, total: space.slots }) : '任务槽位'}>
      {running.map((r) => (
        <li key={r.runId}>
          <ListRow
            interactive
            render={<Link to="/p/$pid/task/$tid" params={{ pid: r.projectId, tid: r.taskId }} />}
            leading={<Text kind="meta" numeric>{r.taskId}</Text>}
            label={r.title}
            actions={<Badge tone={r.stalled ? 'warning' : 'running'}>
              {r.stalled ? t('spaces.slotStalled', { time: ago(r.lastActivity) }) : t('spaces.slotActive', { time: ago(r.lastActivity) })}
            </Badge>}
          />
        </li>
      ))}
      {free > 0 && (
        <ListRow as="li" meta={<Badge tone="neutral">{free === 1 ? t('spaces.slotFree') : t('spaces.slotsFree', { count: free })}</Badge>} />
      )}
      {space.engines.filter(e => e.state === 'limited' && e.affectedCount).map(e => (
        <ListRow as="li" key={e.name}><EngineImpact engine={e} count={e.affectedCount} /></ListRow>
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
  const restoreFocus = useRef(false)
  const maxSlots = space.maxSlots ?? 16
  const recommended = space.recommendedSlots ?? 1
  useLayoutEffect(() => {
    if (value === null && restoreFocus.current) {
      restoreFocus.current = false
      editButton.current?.focus({ preventScroll: true })
    }
  }, [value])

  function closeEditor() {
    restoreFocus.current = true
    setValue(null)
  }

  if (value === null) {
    return (
      <ListRow
        leading={<Text kind="meta">{t('spaces.slotsLabel')}</Text>}
        label={<Text kind="body" numeric>{space.slots}</Text>}
        actions={<Action ref={editButton} variant="ghost" size="compact" onClick={() => setValue(String(space.slots))}>{t('spaces.slotsEdit')}</Action>}
      />
    )
  }
  const problem = slotsProblem(value, maxSlots, t)
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (problem || setSlots.isPending) return
        setSlots.mutate(
          { id: space.id, slots: Number(value) },
          {
            onSuccess: () => {
              toast.success(t('spaces.slotsSaved', { name: space.name, slots: Number(value) }))
              closeEditor()
            },
            onError: (err) => toast.error(err.message),
          },
        )
      }}
    >
      <Field
        id={`slots-${space.id}`}
        label={t('spaces.slotsLabel')}
        hint={t('spaces.slotsHint', { reco: recommended, max: maxSlots, cpu: space.cpu || '—', memory: space.memory || '—' })}
        error={problem || undefined}
      >
        <Control
          kind="input"
          type="number"
          inputMode="numeric"
          min={1}
          max={maxSlots}
          step={1}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      {recommended !== Number(value) && (
        <Action variant="ghost" size="compact" onClick={() => setValue(String(recommended))}>{t('spaces.slotsUseReco')}</Action>
      )}
      <ActionRow
        primary={{ type: 'submit', disabled: !!problem, busy: setSlots.isPending, children: t('spaces.slotsSave') }}
        others={[{ variant: 'ghost', size: 'responsive', onClick: closeEditor, children: t('spaces.keep') }]}
      />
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
        <Action data-remove-space autoFocus={step === 'cancelled'} variant="destructive" onClick={() => setStep('confirming')}>
          <Trash2 />
          {t('spaces.remove')}
        </Action>
      ) : (
        <Inset
          role="group"
          aria-labelledby={`remove-title-${space.id}`}
          aria-describedby={`remove-hint-${space.id}`}
          className="space-y-2"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !remove.isPending) setStep('cancelled')
          }}
        >
          <Text kind="body" render={<p />} id={`remove-title-${space.id}`}>{t('spaces.removeTitle', { name: space.name })}</Text>
          <Text kind="meta" render={<p />} id={`remove-hint-${space.id}`}>{t('spaces.removeHint')}</Text>
          <ActionRow
            align="start"
            others={[{
              autoFocus: true, variant: 'ghost', disabled: remove.isPending, size: 'responsive',
              onClick: () => setStep('cancelled'), children: t('spaces.keep'),
            }]}
            danger={{
              busy: remove.isPending,
              onClick: () => remove.mutate(space.id, {
                onSuccess: () => toast.success(t('spaces.removed', { name: space.name })),
                onError: (err) => toast.error(err.message),
              }),
              children: <><Trash2 />{t('spaces.removeConfirm')}</>,
            }}
          />
        </Inset>
      )}
    </div>
  )
}

function JoinCommand({ empty = false }: { empty?: boolean }) {
  const { t } = useTranslation()
  const invite = useCreateInvite()
  const [copied, setCopied] = useState(false)
  const cmd = invite.data?.command
  const generate = {
    id: 'join-space',
    variant: 'primary' as const,
    busy: invite.isPending,
    onClick: () => invite.mutate(),
    children: <><Plus />{t('spaces.makeInvite')}</>,
  }
  return (
    <div className="min-w-0 space-y-3">
      {empty && <EmptyState scope="page" reason="new" title={t('spaces.empty')} detail={t('spaces.emptyDetail')} action={cmd ? undefined : generate} />}
      {invite.isError && <p role="alert" className="text-sm text-destructive">{invite.error.message}</p>}
      {!cmd ? (
        !empty && <Action {...generate} />
      ) : (
        <>
          <p className="text-[13px] text-muted-foreground">{t('spaces.joinHint')}</p>
          <div className="flex items-stretch gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs whitespace-nowrap select-text">{cmd}</code>
            <Action
              iconOnly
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
            </Action>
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
