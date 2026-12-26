import { PageTopBar } from '@/components/layout/page-top-bar'
import { SettingsScopeSwitch } from '@/components/layout/settings-scope'
import { PageContainer } from '@/components/layout/page-container'
import { AdminShell } from '@/components/layout/admin-shell'
import { CurrentProject, readRecentProject } from '@/lib/overview'
import { useIsDesktop } from '@/lib/use-desktop'
import { BotSlots } from '@/components/space/bot-slots'
import { countProjectRuns, hasUnknownRunOwners, runProjectLabel, slotRunProjectId, spaceProjectRunCount, useSlotSnapshot } from '@/lib/slots'
import { SpaceResources } from '@/components/space/resources'
import { SpaceEngineBindings } from '@/components/space/engine-bindings'
import { EngineImpact, EngineLimit, EngineLog } from '@/components/engine-limit'
import { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Settings, Check, ChevronDown, Copy, Cpu, Lightbulb, MemoryStick, Plus, Trash2 } from 'lucide-react'
import { CopyCommand, QueryView, useTimeAgo } from '@/components/common'
import { MotionFold } from '@/components/common/motion-fold'
import { Action, ActionRow, Badge, Card, ConfirmDialog, Control, EmptyState, Field, ListRow, ModalDialog, Text } from '@/components/patterns'
import { ButtonPreview } from '@/components/patterns/button-preview'
import { useCreateInvite, useDeleteSpace, useProjects, useSetHeavyRuns, useSetSlots, useAllBots } from '@/lib/queries'
import { formatBytes, hasByteCount } from '@/lib/utils'
import { spaceStateTone } from '@/lib/status'
import type { Bot, Project, Space } from '@/lib/types'

function SpaceUsagePlaceholder() {
  return <p role="status" className="text-sm text-muted-foreground">正在读取空间占用…</p>
}

export default function SpacesPage() {
  const { t } = useTranslation()
  const [joinLocal, setJoinLocal] = useState(false)
  const { join } = useSearch({ from: '/spaces' })
  const navigate = useNavigate({ from: '/spaces' })
  // 接入空间 in the admin directory opens the same dialog through ?join (Cadora Iris 管理目录).
  const joinOpen = joinLocal || !!join
  const setJoinOpen = (open: boolean) => {
    setJoinLocal(open)
    if (!open && join) void navigate({ search: {}, replace: true })
  }
  const desktop = useIsDesktop('(min-width: 769px)')
  const wide = useIsDesktop('(min-width: 1280px)')
  // Polled every 3 s so slot counts fall back within seconds of a run ending (same source as the sidebar).
  const spaces = useSlotSnapshot()
  const projects = useProjects()
  // Binding availability can change when a space reports its engines.
  const bots = useAllBots(true, 3000)
  const contextProject = useContext(CurrentProject)
  const recent = readRecentProject() ?? contextProject
  const currentProject = projects.data?.find(project => project.id === recent) ?? projects.data?.[0]
  const current = currentProject?.id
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
    <div className="spaces-page min-h-full bg-[var(--ui-surface-1)]">
      <PageTopBar
        desktop={desktop}
        project="cadora"
        title={t('spaces.title')}
        mobileTitle={t('spaces.title')}
        subtitle="智能体槽位与空间资源"
        mobileSubtitle={spaces.data ? `${spaces.data.length} 个空间` : spaces.isError ? '读取空间失败' : '正在读取空间…'}
        back="previous"
        action={
          <Action variant="ghost" iconOnly nativeButton={false} aria-label="用户设置" render={<Link to="/settings" />}>
            <Settings />
          </Action>
        }
        mobileAction={<SettingsScopeSwitch scope="spaces" />}
      />
      <AdminShell wide={wide} place={{ scope: 'spaces', item: join ? 'join' : 'overview' }}>
      <PageContainer variant={wide ? 'fluid' : 'wide'} padded={!wide} className={wide ? 'space-y-6 px-0 @4xl:px-0' : 'space-y-6'}>
        {spaces.data && <SpaceSummary spaces={spaces.data} />}
        <div className="space-y-2">
          {visible?.map(project => (
            <BotSlots updatedAt={spaces.dataUpdatedAt} key={project.id} spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name}
              runningCount={countProjectRuns(spaces.data, project.id)} />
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
                    <SpaceCard space={s} projects={projects.data} currentProject={currentProject} bots={bots.data} botsError={bots.isError} buttonPreview={index === 0} />
                  </li>
                ))}
              </ul>
              <aside className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-(--ui-radius-control) border border-dashed bg-card px-3 py-2">
                <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-muted-foreground">
                  <Lightbulb className="mt-1 size-4 shrink-0 text-warning-ink" aria-hidden />
                  <span>系统定期为空间体检，统计磁盘资源与工作目录用量。</span>
                </p>
                <Action variant="ghost" size="compact" onClick={() => setJoinOpen(true)}>
                  {t('spaces.join')}
                </Action>
                <ModalDialog
                  open={joinOpen}
                  onOpenChange={setJoinOpen}
                  title={t('spaces.join')}
                  size="md"
                >
                  <JoinCommand />
                </ModalDialog>
              </aside>
            </>
          )}
        </QueryView>
      </PageContainer>
      </AdminShell>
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
        <dt>有运行的空间（全部项目）</dt><dd className="font-medium text-foreground">{activityReported ? `${running} 个` : '未知（等待槽位上报）'}</dd>
      </div>
      <div className="flex items-baseline gap-1">
        <dt>空闲空间</dt><dd className="font-medium text-foreground">{activityReported ? `${idle} 个` : '未知（等待槽位上报）'}</dd>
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

function SpaceCard({ space, projects, currentProject, bots, botsError, buttonPreview }: {
  space: Space; projects?: Project[]; currentProject?: Project; bots?: Bot[]; botsError: boolean; buttonPreview: boolean
}) {
  const { t } = useTranslation()
  const ago = useTimeAgo()
  const tone = spaceStateTone[space.state]
  const projectName = (id: string) => projects?.find(project => project.id === id)?.name
  return (
    <Card
      width="wide"
      heading={<span className="[overflow-wrap:anywhere]">{space.name}</span>}
      meta={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Badge tone={tone} dot>{t(`spaceState.${space.state}`)}</Badge>
          {space.state !== 'online' && <Text kind="meta" numeric>
            {space.lastSeen > 0 ? t('spaces.lastSeen', { time: ago(space.lastSeen) }) : '暂无在线记录'}
          </Text>}
          {space.cpu && <span className="inline-flex items-center gap-1"><Cpu className="size-3.5" />{space.cpu}</span>}
          {space.memory && <span className="inline-flex items-center gap-1"><MemoryStick className="size-3.5" />{space.memory}</span>}
        </span>
      }
    >
      <SpaceSlots space={space} projectName={projectName} />
      {space.state === 'online' && <SlotList space={space} projects={projects} currentProject={currentProject} />}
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
          <dd className="min-w-0 [overflow-wrap:anywhere]">{space.projects.length ? space.projects.map((id) => projects?.find((p) => p.id === id)?.name ?? id).join('、') : '—'}</dd>
        </div>
      </dl>
      <SlotsEditor space={space} />
      <HeavyRunsEditor space={space} />
      <Text kind="meta" render={<p />}>{t('spaces.dataDir')}</Text>
      <RemoveSpace space={space} />
      {buttonPreview && <ButtonPreview variants={['danger']} />}
    </Card>
  )
}

type ProjectName = (id: string) => string | undefined

/** Occupied worker slots by project, excluding the independent merge slots. */
function occupancyByProject(space: Space, projectName: ProjectName) {
  if (!space.runningByProject) return space.slotsUsed > 0 ? '未知' : ''
  const parts = Object.entries(space.runningByProject)
    .filter(([, count]) => count !== 0)
    .map(([id, count]) => `${projectName(id) ?? id} ${count ?? '未知'}`)
  if (space.runningUnknown) parts.push(`未知 ${space.runningUnknown}`)
  return parts.join(' · ')
}

function SpaceSlots({ space, projectName }: { space: Space; projectName: ProjectName }) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const online = space.state === 'online'
  const usage = online && space.slotsUsed != null && space.slots != null
    ? `${space.slotsUsed}/${space.slots}` : null
  const merge = online ? space.mergeSlots : undefined
  const mergeUsage = merge?.used != null && merge.limit != null ? `${merge.used}/${merge.limit}` : null
  const byProject = online ? occupancyByProject(space, projectName) : ''

  return (
    <div className="border-y px-(--ui-space-8) py-(--ui-space-4) text-(length:--ui-text-tab) tabular-nums">
      <Action variant="ghost" size="responsive" aria-expanded={expanded} aria-controls={detailsId}
        onClick={() => setExpanded(value => !value)}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-(--ui-space-8) whitespace-normal border-0 px-0 text-start text-(length:--ui-text-tab)">
        <span className="flex min-w-0 items-center gap-(--ui-space-4)">
          <ChevronDown aria-hidden className={`size-(--ui-space-16) shrink-0 text-muted-foreground${expanded ? ' rotate-180' : ''}`} />
          <span>Bot 槽位与合并槽位</span>
        </span>
        <span className="whitespace-nowrap text-right text-muted-foreground">
          总占用 <strong className="font-medium text-foreground" title={usage == null ? '空间未上报 Bot 槽位占用或上限' : undefined}>{usage ?? '未知'}</strong>
        </span>
      </Action>
      <MotionFold id={detailsId} open={expanded}>
        {byProject && <p className="pb-(--ui-space-4) pl-(--ui-space-20) text-muted-foreground [overflow-wrap:anywhere]">按项目 {byProject}</p>}
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-(--ui-space-8) gap-y-(--ui-space-4) pb-(--ui-space-8) pl-(--ui-space-20)">
          <dt className="text-muted-foreground">合并槽位占用</dt>
          <dd className="text-right font-medium" title={mergeUsage == null ? '空间未上报合并槽位占用或上限' : undefined}>{mergeUsage ?? '未知'}</dd>
          <dt className="text-muted-foreground">排队合并</dt>
          <dd className="text-right font-medium" title={merge?.queued == null ? '空间未上报排队合并数' : undefined}>{merge?.queued ?? '未知'}</dd>
        </dl>
      </MotionFold>
    </div>
  )
}

function SlotList({ space, projects, currentProject }: { space: Space; projects?: Project[]; currentProject?: Project }) {
  const { t } = useTranslation()
  const ago = useTimeAgo()
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  // Running includes merges, which have their own capacity.
  const running = space.running ?? []
  const count = currentProject ? spaceProjectRunCount(space, currentProject.id) : null
  const active = count != null && count > 0
  const unknownOwner = hasUnknownRunOwners(space)
  const occupiedByOthers = count === 0 && (
    Object.entries(space.runningByProject ?? {}).some(([pid, used]) => pid !== currentProject?.id && used != null && used > 0)
    || running.some(run => {
      const pid = slotRunProjectId(run)
      return pid && pid !== currentProject?.id
    })
  )
  const status = active ? `本项目运行 ${count} 项` : count == null ? '本项目运行：未知'
    : occupiedByOthers ? '被其他项目占用' : '暂无本项目任务'
  const note = !currentProject ? '尚未确定当前项目'
    : unknownOwner ? '有运行归属未知'
    : count == null ? '尚未收到项目运行数' : undefined
  const slotUsageKnown = space.slots != null && space.slotsUsed != null
  const free = slotUsageKnown ? Math.max(space.slots - space.slotsUsed, 0) : undefined
  return (
    <div data-space-running className="space-y-(--ui-space-4)">
      <div className="flex min-w-0 items-center justify-between gap-(--ui-space-8)">
        <div className="flex min-w-0 flex-wrap items-center gap-x-(--ui-space-8) gap-y-(--ui-space-4) text-(length:--ui-text-tab)">
          <Badge tone={active ? 'running' : 'neutral'}>{status}</Badge>
          {currentProject && <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{currentProject.name}</span>}
          {note && <span className="text-muted-foreground">{note}</span>}
        </div>
        {running.length > 0 && (
          <Action variant="ghost" size="responsive" className="shrink-0" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(value => !value)}>
            {expanded ? '收起明细' : '运行明细'}
            <ChevronDown aria-hidden className={expanded ? 'rotate-180' : undefined} />
          </Action>
        )}
      </div>
      {running.length > 0 && (
        <MotionFold id={detailsId} open={expanded}>
          <ul className="space-y-(--ui-space-4)" aria-label="运行明细">
            {running.map(r => {
              const pid = slotRunProjectId(r)
              return (
                <li key={r.runId}>
                  <ListRow
                    interactive={!!pid}
                    render={pid ? <Link to="/p/$pid/task/$tid" params={{ pid, tid: r.taskId }} /> : undefined}
                    label={r.title || r.taskId}
                    meta={<>
                      {r.title && <span className="mr-(--ui-space-8) tabular-nums">{r.taskId}</span>}
                      <span>所属项目：{runProjectLabel(r, id => projects?.find(project => project.id === id)?.name)}</span>
                    </>}
                    actions={<Badge tone={r.stalled ? 'warning' : 'running'}>
                      {r.stalled ? t('spaces.slotStalled', { time: ago(r.lastActivity) }) : t('spaces.slotActive', { time: ago(r.lastActivity) })}
                    </Badge>}
                  />
                </li>
              )
            })}
          </ul>
        </MotionFold>
      )}
      <ul className="space-y-1" aria-label={slotUsageKnown ? t('spaces.slots', { used: space.slotsUsed, total: space.slots }) : '任务槽位'}>
        {free != null && free > 0 && (
          <ListRow as="li" meta={<Badge tone="neutral">{free === 1 ? t('spaces.slotFree') : t('spaces.slotsFree', { count: free })}</Badge>} />
        )}
        {space.engines.filter(e => e.state === 'limited' && e.affectedCount).map(e => (
          <ListRow as="li" key={e.name}><EngineImpact engine={e} count={e.affectedCount} /></ListRow>
        ))}
      </ul>
    </div>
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

/** The space's default heavy limit: half its slots, at least one (space/heavy.go). */
const defaultHeavyRuns = (slots: number) => Math.max(1, Math.ceil(slots / 2))

function HeavyRunsEditor({ space }: { space: Space }) {
  const { t } = useTranslation()
  const setHeavy = useSetHeavyRuns()
  const [value, setValue] = useState<string | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const max = Math.max(space.slots, 1)
  const def = defaultHeavyRuns(space.slots)
  const current = space.heavyRuns ?? 0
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
  function save(n: number) {
    setHeavy.mutate(
      { id: space.id, heavyRuns: n },
      {
        onSuccess: () => {
          toast.success(n === 0 ? t('spaces.heavyDefaultSaved', { name: space.name }) : t('spaces.heavySaved', { name: space.name, n }))
          closeEditor()
        },
        onError: (err) => toast.error(err.message),
      },
    )
  }

  if (value === null) {
    return (
      <ListRow
        leading={<Text kind="meta">{t('spaces.heavyLabel')}</Text>}
        label={<Text kind="body" numeric>{current > 0 ? current : t('spaces.heavyDefault', { n: def })}</Text>}
        actions={<Action ref={editButton} variant="ghost" size="compact" onClick={() => setValue(String(current > 0 ? current : def))}>{t('spaces.slotsEdit')}</Action>}
      />
    )
  }
  const n = Number(value)
  const problem = value.trim() === '' || !Number.isInteger(n) || n < 1 || n > max ? t('spaces.heavyRange', { max }) : ''
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (problem || setHeavy.isPending) return
        save(n)
      }}
    >
      <Field id={`heavy-${space.id}`} label={t('spaces.heavyLabel')} hint={t('spaces.heavyHint', { max, def })} error={problem || undefined}>
        <Control kind="input" type="number" inputMode="numeric" min={1} max={max} step={1} autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      {current > 0 && (
        <Action variant="ghost" size="compact" disabled={setHeavy.isPending} onClick={() => save(0)}>{t('spaces.heavyUseDefault')}</Action>
      )}
      <ActionRow
        primary={{ type: 'submit', disabled: !!problem, busy: setHeavy.isPending, children: t('spaces.slotsSave') }}
        others={[{ variant: 'ghost', size: 'responsive', onClick: closeEditor, children: t('spaces.keep') }]}
      />
    </form>
  )
}

function RemoveSpace({ space }: { space: Space }) {
  const { t } = useTranslation()
  const remove = useDeleteSpace()
  const [confirming, setConfirming] = useState(false)
  return (
    <ConfirmDialog
      open={confirming}
      onOpenChange={setConfirming}
      trigger={(
        <Action data-remove-space variant="destructive">
          <Trash2 />
          {t('spaces.remove')}
        </Action>
      )}
      title={t('spaces.removeTitle', { name: space.name })}
      description={t('spaces.removeHint')}
      cancelLabel={t('spaces.keep')}
      confirmLabel={t('spaces.removeConfirm')}
      busy={remove.isPending}
      onConfirm={() => remove.mutate(space.id, {
        onSuccess: () => {
          setConfirming(false)
          toast.success(t('spaces.removed', { name: space.name }))
        },
        onError: (err) => toast.error(err.message),
      })}
    />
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
