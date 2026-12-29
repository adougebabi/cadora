import { PageTopBar } from '@/components/layout/page-top-bar'
import { TabsList, TabsRoot } from '@/components/ui/tabs'
import { SettingsScopeSwitch } from '@/components/layout/settings-scope'
import { PageContainer } from '@/components/layout/page-container'
import { AdminShell } from '@/components/layout/admin-shell'
import { CurrentProject, readRecentProject } from '@/lib/overview'
import { useIsDesktop, useIsFrameDesktop } from '@/lib/use-desktop'
import { BotSlots } from '@/components/space/bot-slots'
import { MemberAvatar } from '@/components/bot/avatar'
import { availableNote, countProjectWorkers, hasUnknownRunOwners, runProjectLabel, slotRunProjectId, spaceProjectRunCount, useSlotSnapshot } from '@/lib/slots'
import { SpaceResources } from '@/components/space/resources'
import { SpaceEngineBindings } from '@/components/space/engine-bindings'
import { EngineImpact, EngineLimit, EngineLog } from '@/components/engine-limit'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Check, ChevronDown, Copy, Cpu, HardDrive, Lightbulb, MemoryStick, Plus, Server, SlidersHorizontal, Trash2 } from 'lucide-react'
import { CopyCommand, QueryView, useTimeAgo } from '@/components/common'
import { MotionFold } from '@/components/common/motion-fold'
import { Action, Badge, Card, ConfirmDialog, ContentPanel, DirectoryRow, EmptyState, FormOverlay, ListRow, PanelSection, SideSheet, Stepper, Text } from '@/components/patterns'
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
  const desktop = useIsFrameDesktop()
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
  const [sheet, setSheet] = useState<{ kind: 'space' | 'runs'; id: string } | { kind: 'storage' | 'concurrency' | 'projects' }>()
  // 调整并发 opens on its own, not stacked on the side sheet it was started from.
  const [adjusting, setAdjusting] = useState<string>()
  const sheetSpace = sheet && 'id' in sheet ? spaces.data?.find(space => space.id === sheet.id) : undefined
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
        subtitle={spaces.data ? `全部项目 · ${spaces.data.length} 个空间` : '全部项目'}
        mobileSubtitle={spaces.data ? `全部项目 · ${spaces.data.length} 个空间` : spaces.isError ? '读取空间失败' : '正在读取空间…'}
        back="previous"
        mobileAction={<SettingsScopeSwitch scope="spaces" />}
      />
      {!wide && (
        <TabsRoot value={join ? 'join' : 'overview'} onValueChange={value => {
          if (value === 'join') setJoinOpen(true)
          else if (value === 'runs') { const online = spaces.data?.find(space => space.state === 'online'); if (online) setSheet({ kind: 'runs', id: online.id }) }
        }} className="gap-0">
          <TabsList label="空间" value={join ? 'join' : 'overview'} fill className="iris-admin-tabs iris-admin-tabs-even"
            items={[{ value: 'overview', label: '空间概况' }, { value: 'runs', label: '运行明细' }, { value: 'join', label: '接入空间' }]} />
        </TabsRoot>
      )}
      <AdminShell wide={wide} place={{ scope: 'spaces', item: join ? 'join' : 'overview' }}>
      <PageContainer variant={wide ? 'fluid' : 'wide'} padded={!wide} className={wide ? 'px-0 @4xl:px-0' : undefined}>
        <ContentPanel aria-label="空间概况" data-spaces-panel className={wide ? 'max-w-none border-0 p-0 shadow-none' : undefined}>
          <QueryView
            query={spaces}
            loading={<SpaceUsagePlaceholder />}
            empty={<JoinCommand empty />}
          >
            {(list) => (
              <>
                <PanelSection title="已接入空间" end={<span className="text-(--ui-primary-ink)">{list.length} 个空间</span>}>
                  <ul>
                    {list.map((s, index) => (
                      <li key={s.id} onFocusCapture={() => { focusedSpace.current = { id: s.id, index } }} className="grid gap-(--ui-space-12) [&+li]:mt-(--ui-space-4)">
                        <DirectoryRow icon={<Server data-space-state={s.state === 'online' && s.engines.some(e => e.state === 'limited') ? 'limited' : s.state} />} title={s.name} detail={spaceDetail(s, id => projects.data?.find(project => project.id === id)?.name)}
                          end={<span className={stateInk[s.state === 'online' && s.engines.some(e => e.state === 'limited') ? 'limited' : s.state]}>
                            {s.state === 'online' && s.engines.some(e => e.state === 'limited') ? '受限' : t(`spaceState.${s.state}`)}
                          </span>}
                          aria-haspopup="dialog" onClick={() => setSheet({ kind: 'space', id: s.id })} />
                        {s.state === 'online' && <RunInset space={s} onDetails={() => setSheet({ kind: 'runs', id: s.id })} />}
                      </li>
                    ))}
                    <li className="hidden">
                      <DirectoryRow id="join-space" icon={<Plus />} title={t('spaces.join')} detail="在服务器上运行一条命令接入" aria-haspopup="dialog" onClick={() => setJoinOpen(true)} />
                    </li>
                  </ul>
                </PanelSection>
                <PanelSection title="资源与分配">
                  <ul>
                    <li><DirectoryRow icon={<HardDrive />} title="存储与缓存" detail={diskSummary(list)} end="查看" aria-haspopup="dialog" onClick={() => setSheet({ kind: 'storage' })} /></li>
                    <li><DirectoryRow icon={<SlidersHorizontal />} title="并发设置" detail="配置 Bot 槽位与同时验收数" end="调整" aria-haspopup="dialog" onClick={() => list.length === 1 ? setAdjusting(list[0].id) : setSheet({ kind: 'concurrency' })} /></li>
                  </ul>
                </PanelSection>
                <p className="flex items-start gap-(--ui-space-8) text-(length:--ui-text-3) text-(--ui-ink-3)">
                  <Lightbulb className="size-(--ui-space-16) shrink-0 text-warning-ink" aria-hidden />
                  系统定期为空间体检，统计磁盘资源与工作目录用量。
                </p>
                <SideSheet open={!!sheet} onOpenChange={open => { if (!open) setSheet(undefined) }} className="data-[side=right]:sm:max-w-(--ui-card-w-standard)"
                  title={sheet?.kind === 'runs' ? '运行明细' : sheet?.kind === 'storage' ? '存储与缓存' : sheet?.kind === 'concurrency' ? '并发设置' : sheet?.kind === 'projects' ? '项目槽位' : sheetSpace?.name ?? '空间'}
                  description={sheet?.kind === 'runs' && sheetSpace ? `${sheetSpace.name} · ${sheetSpace.running?.length ?? 0} 个槽位使用中` : undefined}>
                  {sheet?.kind === 'space' && sheetSpace && (
                    <SpaceCard space={sheetSpace} projects={projects.data} currentProject={currentProject} bots={bots.data} botsError={bots.isError} buttonPreview={false} />
                  )}
                  {sheet?.kind === 'runs' && sheetSpace && <RunRows space={sheetSpace} bots={bots.data} projectName={id => projects.data?.find(project => project.id === id)?.name} />}
                  {sheet?.kind === 'storage' && list.map(space => (
                    <section key={space.id} className="grid gap-(--ui-space-12) [&+section]:mt-(--ui-space-24)">
                      <h3 className="text-(length:--ui-text-card) font-semibold text-(--ui-ink-1)">{space.name}</h3>
                      <SpaceResources space={space} />
                    </section>
                  ))}
                  {sheet?.kind === 'concurrency' && list.map(space => (
                    <section key={space.id} className="grid gap-(--ui-space-12) [&+section]:mt-(--ui-space-24)">
                      <h3 className="text-(length:--ui-text-card) font-semibold text-(--ui-ink-1)">{space.name}</h3>
                      <ConcurrencyRow space={space} onAdjust={() => { setSheet(undefined); setAdjusting(space.id) }} />
                    </section>
                  ))}
                  {sheet?.kind === 'concurrency' && (
                    <section className="mt-(--ui-space-24) mb-(--ui-space-12) grid gap-(--ui-space-12)">
                      <h3 className="text-(length:--ui-text-card) font-semibold text-(--ui-ink-1)">项目槽位</h3>
                      <p className="text-(length:--ui-text-detail) text-(--ui-ink-3)">{availableNote}</p>
                    </section>
                  )}
                  {(sheet?.kind === 'projects' || sheet?.kind === 'concurrency') && <div className="grid gap-(--ui-space-8)">
                    {visible?.map(project => (
                      <BotSlots updatedAt={spaces.dataUpdatedAt} key={project.id} spaces={spaces.data} bots={bots.data} pid={project.id} title={project.name}
                        runningCount={countProjectWorkers(spaces.data, project.id)} />
                    ))}
                  </div>}
                </SideSheet>
                {(() => {
                  const space = list.find(s => s.id === adjusting)
                  return space && <ConcurrencyOverlay key={space.id} space={space} onClose={() => setAdjusting(undefined)} />
                })()}
              </>
            )}
          </QueryView>
          <FormOverlay
            open={joinOpen}
            onOpenChange={setJoinOpen}
            title={t('spaces.join')}
            size="md"
          >
            <JoinCommand sheet />
          </FormOverlay>
        </ContentPanel>
      </PageContainer>
      </AdminShell>
    </div>
  )
}

const stateInk = {
  online: 'text-(--ui-success-ink)',
  limited: 'text-(--ui-warning-ink)',
  offline: 'text-(--ui-ink-3)',
  disabled: 'text-(--ui-ink-3)',
} as const

/** The row's second line: what the space serves and how much room it has, or why it is held back. */
function spaceDetail(space: Space, projectName: (id: string) => string | undefined) {
  const limited = space.engines.filter(engine => engine.state === 'limited').length
  if (space.state === 'online' && limited) return `${limited} 个引擎暂停派工`
  const projects = space.projects.map(id => projectName(id) ?? id).join('、') || '未分配项目'
  if (space.state !== 'online') return projects
  return hasByteCount(space.diskFreeBytes) ? `${projects} · 剩余 ${formatBytes(space.diskFreeBytes)}` : projects
}

function diskSummary(spaces: Space[]) {
  const reported = spaces.filter(space => space.state === 'online').flatMap(space => hasByteCount(space.diskFreeBytes) ? [space.diskFreeBytes] : [])
  return reported.length ? `在线空间共剩余 ${formatBytes(reported.reduce((total, bytes) => total + bytes, 0))}` : '查看占用目录，清理闲置缓存'
}

/** 运行情况：Bot 槽位一格一段，合并槽位一句话，运行明细打开侧栏。 */
function RunInset({ space, onDetails }: { space: Space; onDetails: () => void }) {
  const known = space.slots != null && space.slotsUsed != null
  const merge = space.mergeSlots
  const mergeText = merge?.used == null ? '合并槽位未上报' : merge.used === 0 ? '合并槽位空闲'
    : `合并槽位 ${merge.used}${merge.limit != null ? ` / ${merge.limit}` : ''}${merge.queued ? ` · 排队 ${merge.queued}` : ''}`
  return (
    <div data-space-run-inset className="grid gap-(--ui-space-12) rounded-(--ui-radius-inset) bg-(--ui-surface-3) p-(--ui-space-16) tabular-nums">
      <div className="flex items-baseline justify-between gap-(--ui-space-12)">
        <span className="text-(length:--ui-text-2) font-medium text-(--ui-ink-1)">Bot 槽位</span>
        <span className="text-(length:--ui-text-3) text-(--ui-ink-3)">{known ? `已用 ${space.slotsUsed} / ${space.slots}` : '占用未知'}</span>
      </div>
      {known && space.slots > 0 && (
        <div role="img" aria-label={`Bot 槽位已用 ${space.slotsUsed} / ${space.slots}`} className="flex gap-(--ui-space-4)">
          {Array.from({ length: space.slots }, (_, i) => (
            <span key={i} className={`h-(--ui-space-8) flex-1 rounded-(--ui-radius-pill) ${i < space.slotsUsed ? 'bg-(--ui-primary)' : 'bg-(--ui-surface-4)'}`} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-(--ui-space-12)">
        <span className="text-(length:--ui-text-detail) text-(--ui-ink-2)">{mergeText}</span>
        <Action variant="ghost" aria-haspopup="dialog" onClick={onDetails}
          className="-my-(--ui-space-12) min-h-(--ui-control-h-touch) px-0 text-(length:--ui-text-detail) font-medium text-(--ui-primary-ink) [--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] hover:underline">
          运行明细
        </Action>
      </div>
    </div>
  )
}

/** 运行明细侧栏：每个占用槽位的 Bot 一行，点进任务；末尾是合并槽位。 */
function RunRows({ space, bots, projectName }: { space: Space; bots?: Bot[]; projectName: ProjectName }) {
  const { t } = useTranslation()
  const ago = useTimeAgo()
  const running = space.running ?? []
  const merge = space.mergeSlots
  return (
    <div className="grid gap-(--ui-space-16)">
      {running.length ? (
        <ul aria-label="运行明细">
          {running.map(r => {
            const pid = slotRunProjectId(r)
            const bot = bots?.find(item => item.id === r.botId)
            return (
              <li key={r.runId}>
                <DirectoryRow static={!pid}
                  render={pid ? <Link to="/p/$pid/task/$tid" params={{ pid, tid: r.taskId }} /> : undefined}
                  icon={bot ? <MemberAvatar bot={bot} size={36} still /> : <Server />}
                  title={bot?.name ?? r.bot ?? r.title ?? r.taskId}
                  detail={<>
                    {(bot || r.bot) && <>{r.title || r.taskId} · </>}{runProjectLabel(r, projectName)} · {r.stalled ? t('spaces.slotStalled', { time: ago(r.lastActivity) }) : t('spaces.slotActive', { time: ago(r.lastActivity) })}
                  </>}
                  end={pid ? '看任务' : undefined} />
              </li>
            )
          })}
        </ul>
      ) : <p className="text-(length:--ui-text-2) text-(--ui-ink-3)">没有占用中的槽位</p>}
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-(--ui-space-12) gap-y-(--ui-space-8) border-t border-(--ui-seam) pt-(--ui-space-12) text-(length:--ui-text-detail) tabular-nums">
        <dt className="text-(--ui-ink-2)">同时验收（合并槽位）</dt>
        <dd className="font-medium text-(--ui-ink-1)">{merge?.used != null && merge.limit != null ? `${merge.used} / ${merge.limit}` : '未知'}</dd>
        <dt className="text-(--ui-ink-2)">排队合并</dt>
        <dd className="font-medium text-(--ui-ink-1)">{merge?.queued ?? '未知'}</dd>
      </dl>
    </div>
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
      className="@container border-0 bg-transparent p-0 shadow-none"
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
      <div className="grid min-w-0 grid-cols-1 gap-5 border-t pt-4 @xl:grid-cols-2">
        <SpaceEngineBindings space={space} bots={bots} botsError={botsError} />
        <div className="min-w-0 space-y-3 border-t pt-4 @xl:border-t-0 @xl:pt-0">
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
      <ConcurrencyRow space={space} />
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
/** Cadora Iris 调整并发 (G 14): the current numbers in a row; 调整 opens steppers for slots and concurrent checks. */
function ConcurrencyRow({ space, onAdjust }: { space: Space; onAdjust?: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const heavy = space.heavyRuns || defaultHeavyRuns(space.slots)
  return (
    <>
      <ListRow
        leading={<Text kind="meta">并发</Text>}
        label={<Text kind="body" numeric>{`${t('spaces.slotsLabel')} ${space.slots} · ${t('spaces.heavyLabel')} ${heavy}`}</Text>}
        actions={<Action variant="ghost" size="compact" aria-haspopup="dialog" onClick={() => onAdjust ? onAdjust() : setOpen(true)}>调整</Action>}
      />
      {open && <ConcurrencyOverlay space={space} onClose={() => setOpen(false)} />}
    </>
  )
}

function ConcurrencyOverlay({ space, onClose }: { space: Space; onClose: () => void }) {
  const { t } = useTranslation()
  const setSlots = useSetSlots()
  const setHeavy = useSetHeavyRuns()
  const maxSlots = space.maxSlots ?? 16
  const recommended = Math.min(space.recommendedSlots ?? 1, maxSlots)
  const [slots, setSlotCount] = useState(Math.min(space.slots, maxSlots) || 1)
  // 0 follows the default (half the slots); a number is set by hand.
  const [heavy, setHeavyCount] = useState(space.heavyRuns ?? 0)
  const shownHeavy = Math.min(heavy || defaultHeavyRuns(slots), slots)
  const busy = setSlots.isPending || setHeavy.isPending

  async function save() {
    try {
      if (slots !== space.slots) await setSlots.mutateAsync({ id: space.id, slots })
      const nextHeavy = heavy === 0 ? 0 : shownHeavy
      if (nextHeavy !== (space.heavyRuns ?? 0)) await setHeavy.mutateAsync({ id: space.id, heavyRuns: nextHeavy })
      toast.success(`${space.name} 并发已更新，空间下次心跳（约 30 秒内）生效`)
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <FormOverlay open onOpenChange={next => { if (!next) onClose() }} title="调整并发" description={space.name} size="sm"
      footer={<>
        <Action variant="secondary" disabled={busy} onClick={() => { setSlotCount(recommended); setHeavyCount(0) }}>{t('spaces.heavyUseDefault')}</Action>
        <Action variant="primary" busy={busy} onClick={() => void save()}>保存设置</Action>
      </>}>
      <div className="grid gap-(--ui-space-8)" data-testid="concurrency-steppers">
        <Stepper label={`Bot ${t('spaces.slotsLabel')}`} value={slots} max={maxSlots} onChange={setSlotCount} />
        <Stepper label={t('spaces.heavyLabel')} value={shownHeavy} max={slots} onChange={setHeavyCount} />
        <p className="text-(length:--ui-text-3) leading-relaxed text-(--ui-ink-3)">
          节点上限为 {maxSlots}，建议 {recommended}。默认同时验收数取总槽位的一半，向上取整。
        </p>
        <section aria-label="槽位说明" className="grid gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-surface-3) p-(--ui-space-12) text-(length:--ui-text-3) leading-relaxed text-(--ui-ink-2)">
          <p className="text-(--ui-ink-1)">槽位数就是这台空间同时跑的任务数，没有空槽时任务排队等待</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-(--ui-space-12) gap-y-(--ui-space-8)">
            <dt className="font-medium text-(--ui-ink-1)">占槽位</dt>
            <dd>命令行引擎和 API 引擎跑的任务；验收在等「同时验收数」时也占着槽位</dd>
            <dt className="font-medium text-(--ui-ink-1)">不占槽位</dt>
            <dd>PM 对话；合并任务，它另有独立的合并槽位</dd>
          </dl>
        </section>
      </div>
    </FormOverlay>
  )
}

/** The space's default heavy limit: half its slots, at least one (space/heavy.go). */
const defaultHeavyRuns = (slots: number) => Math.max(1, Math.ceil(slots / 2))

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
      title={t('spaces.remove')}
      description={`确定删除「${space.name}」？`}
      cancelLabel="保留空间"
      confirmLabel={t('spaces.removeConfirm')}
      busy={remove.isPending}
      onConfirm={() => remove.mutate(space.id, {
        onSuccess: () => {
          setConfirming(false)
          toast.success(t('spaces.removed', { name: space.name }))
        },
        onError: (err) => toast.error(err.message),
      })}
    >
      <p className="text-(length:--ui-text-3) text-(--iris-muted)">{t('spaces.removeHint')}</p>
    </ConfirmDialog>
  )
}

function JoinCommand({ empty = false, sheet = false }: { empty?: boolean; sheet?: boolean }) {
  const { t } = useTranslation()
  const invite = useCreateInvite()
  const [copied, setCopied] = useState(false)
  const cmd = invite.data?.command
  // Cadora Iris B 21: the sheet makes the command as it opens and leads with copying it.
  const started = useRef(false)
  useEffect(() => {
    if (!sheet || started.current) return
    started.current = true
    invite.mutate()
  }, [sheet, invite])
  const copy = async () => {
    if (!cmd) return
    try {
      await navigator.clipboard.writeText(cmd)
    } catch {
      toast.error('复制失败，请手动选择并复制命令')
      return
    }
    setCopied(true)
    toast.success('已复制接入命令')
    setTimeout(() => setCopied(false), 1800)
  }

  const generate = {
    id: 'join-space',
    variant: 'primary' as const,
    busy: invite.isPending,
    onClick: () => invite.mutate(),
    children: <><Plus />{t('spaces.makeInvite')}</>,
  }
  if (sheet) return (
    <div data-join-sheet className="grid min-w-0 gap-(--ui-space-16)">
      <div className="grid gap-(--ui-space-8)">
        <h3 className="text-(length:--ui-text-2) font-bold text-(--ui-ink-1)">在新机器上运行接入命令</h3>
        <p className="text-(length:--ui-text-3) text-(--iris-muted)">{t('spaces.inviteHint')}。{t('spaces.joinHint')}</p>
      </div>
      {invite.isError && <p role="alert" className="text-(length:--ui-text-3) text-destructive">{invite.error.message}</p>}
      <div className="grid gap-(--ui-space-8) rounded-(--ui-radius-control) bg-(--ui-surface-3) p-(--ui-space-16)">
        <p className="text-(length:--ui-text-2) text-(--ui-ink-1)">{cmd ? '接入命令已生成' : invite.isPending ? '正在生成接入命令…' : '还没有生成接入命令'}</p>
        {cmd && <code className="block min-w-0 overflow-x-auto font-mono text-(length:--ui-text-3) whitespace-nowrap text-(--ui-ink-2) select-text">{cmd}</code>}
      </div>
      {cmd
        ? <Action id="join-space" variant="primary" onClick={copy}>{copied ? <Check /> : <Copy />}{copied ? t('spaces.copied') : '复制接入命令'}</Action>
        : <Action {...generate} />}
      {invite.data?.manual && (
        <details className="text-(length:--ui-text-3) text-(--iris-muted)">
          <summary>{t('spaces.thenRun')}</summary>
          <code className="mt-(--ui-space-8) block overflow-x-auto rounded-(--ui-radius-control) bg-(--ui-surface-3) p-(--ui-space-12) font-mono whitespace-nowrap select-text">{invite.data.manual}</code>
        </details>
      )}
      {cmd && <p role="status" className="text-center text-(length:--ui-text-3) text-(--iris-muted)">正在等待空间连接…</p>}
    </div>
  )
  return (
    <div className="min-w-0 space-y-3">
      {empty && <EmptyState scope="page" reason="new" title={t('spaces.empty')} detail={t('spaces.emptyDetail')} action={cmd ? undefined : generate} />}
      {invite.isError && <p role="alert" className="text-sm text-destructive">{invite.error.message}</p>}
      {!cmd ? (
        !empty && <Action {...generate} />
      ) : (
        <>
          <p className="text-(length:--ui-text-detail) text-muted-foreground">{t('spaces.joinHint')}</p>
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
              <p className="text-(length:--ui-text-detail) text-muted-foreground">{t('spaces.thenRun')}</p>
              <code className="block overflow-x-auto rounded-md bg-muted px-3 py-2.5 font-mono text-xs whitespace-nowrap select-text">{invite.data.manual}</code>
            </>
          )}
        </>
      )}
    </div>
  )
}
